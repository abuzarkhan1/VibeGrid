// EXTERNAL(macOS): Apple's `SFSpeechRecognizer` and `AVAudioEngine` are neither `Send` nor
// `Sync`, requiring a single dedicated thread to own them end-to-end.

#[cfg(target_os = "macos")]
mod macos {
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::Bool;
    use objc2::AnyThread;
    use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};
    use objc2_avf_audio::{AVAudioEngine, AVAudioInputNode, AVAudioPCMBuffer, AVAudioTime};
    use objc2_foundation::NSError;
    use objc2_speech::{
        SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTask,
        SFSpeechRecognizer, SFSpeechRecognizerAuthorizationStatus,
    };
    use serde::Serialize;
    use tauri::{AppHandle, Emitter};

    const DICTATION_EVENT: &str = "dictation:event";
    const POLL: Duration = Duration::from_millis(100);
    const FINAL_WAIT: Duration = Duration::from_secs(2);
    const SPEECH_OFF: &str = "Speech recognition is turned off for VibeGrid. Enable it in System Settings › Privacy & Security › Speech Recognition.";
    const MIC_OFF: &str = "Microphone access is turned off for VibeGrid. Enable it in System Settings › Privacy & Security › Microphone.";

    #[derive(Clone, Serialize)]
    #[serde(tag = "kind", rename_all = "camelCase")]
    enum DictationEvent {
        Status { status: &'static str },
        Level { level: f32 },
        Partial { text: String },
        Final { text: String },
        Error { message: String },
    }

    enum Recognition {
        Partial(String),
        Final(String),
        Error(String),
    }

    enum Outcome {
        Final(String),
        Failed(String),
    }

    struct Capture {
        input: Retained<AVAudioInputNode>,
        engine: Retained<AVAudioEngine>,
        request: Retained<SFSpeechAudioBufferRecognitionRequest>,
        task: Retained<SFSpeechRecognitionTask>,
        stopped: bool,
    }

    impl Capture {
        fn stop(&mut self) {
            if self.stopped {
                return;
            }
            self.stopped = true;
            unsafe {
                self.input.removeTapOnBus(0);
                self.engine.stop();
                self.request.endAudio();
            }
        }
    }

    impl Drop for Capture {
        fn drop(&mut self) {
            self.stop();
            unsafe { self.task.cancel() };
        }
    }

    fn active() -> &'static Mutex<Option<Sender<()>>> {
        static ACTIVE: OnceLock<Mutex<Option<Sender<()>>>> = OnceLock::new();
        ACTIVE.get_or_init(|| Mutex::new(None))
    }

    fn emit(app: &AppHandle, event: DictationEvent) {
        let _ = app.emit(DICTATION_EVENT, event);
    }

    pub fn start(app: AppHandle) -> Result<(), String> {
        let mut slot = active()
            .lock()
            .map_err(|_| "Dictation state is unavailable".to_string())?;
        if slot.is_some() {
            return Err("Dictation is already running".into());
        }
        let (stop_tx, stop_rx) = mpsc::channel();
        *slot = Some(stop_tx);
        let spawned = std::thread::Builder::new()
            .name("dictation".into())
            .spawn(move || {
                match run_session(&app, &stop_rx) {
                    Outcome::Failed(message) => emit(&app, DictationEvent::Error { message }),
                    Outcome::Final(text) => emit(&app, DictationEvent::Final { text }),
                }
                if let Ok(mut slot) = active().lock() {
                    *slot = None;
                }
            });
        if let Err(error) = spawned {
            *slot = None;
            return Err(format!("Could not start dictation: {error}"));
        }
        Ok(())
    }

    pub fn stop() {
        if let Ok(slot) = active().lock() {
            if let Some(stop) = slot.as_ref() {
                let _ = stop.send(());
            }
        }
    }

    fn stop_requested(stop_rx: &Receiver<()>) -> bool {
        match stop_rx.try_recv() {
            Ok(()) | Err(TryRecvError::Disconnected) => true,
            Err(TryRecvError::Empty) => false,
        }
    }

    fn wait_flag(
        answer: Receiver<bool>,
        stop_rx: &Receiver<()>,
        denied: &str,
    ) -> Result<(), Outcome> {
        loop {
            match answer.recv_timeout(POLL) {
                Ok(true) => return Ok(()),
                Ok(false) => return Err(Outcome::Failed(denied.into())),
                Err(RecvTimeoutError::Disconnected) => {
                    return Err(Outcome::Failed(
                        "The system did not answer the permission request.".into(),
                    ));
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            if stop_requested(stop_rx) {
                return Err(Outcome::Final(String::new()));
            }
        }
    }

    fn ensure_speech(stop_rx: &Receiver<()>) -> Result<(), Outcome> {
        let status = unsafe { SFSpeechRecognizer::authorizationStatus() };
        if status == SFSpeechRecognizerAuthorizationStatus::Authorized {
            return Ok(());
        }
        if status == SFSpeechRecognizerAuthorizationStatus::Denied
            || status == SFSpeechRecognizerAuthorizationStatus::Restricted
        {
            return Err(Outcome::Failed(SPEECH_OFF.into()));
        }
        let (answer_tx, answer_rx) = mpsc::channel();
        let handler: RcBlock<dyn Fn(SFSpeechRecognizerAuthorizationStatus)> =
            RcBlock::new(move |status: SFSpeechRecognizerAuthorizationStatus| {
                let _ = answer_tx.send(status == SFSpeechRecognizerAuthorizationStatus::Authorized);
            });
        unsafe { SFSpeechRecognizer::requestAuthorization(&handler) };
        wait_flag(answer_rx, stop_rx, SPEECH_OFF)
    }

    fn ensure_microphone(stop_rx: &Receiver<()>) -> Result<(), Outcome> {
        let Some(media) = (unsafe { AVMediaTypeAudio }) else {
            return Err(Outcome::Failed(
                "This Mac does not expose an audio input.".into(),
            ));
        };
        let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(media) };
        if status == AVAuthorizationStatus::Authorized {
            return Ok(());
        }
        if status == AVAuthorizationStatus::Denied || status == AVAuthorizationStatus::Restricted {
            return Err(Outcome::Failed(MIC_OFF.into()));
        }
        let (answer_tx, answer_rx) = mpsc::channel();
        let handler: RcBlock<dyn Fn(Bool)> = RcBlock::new(move |granted: Bool| {
            let _ = answer_tx.send(granted.as_bool());
        });
        unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(media, &handler) };
        wait_flag(answer_rx, stop_rx, MIC_OFF)
    }

    fn error_text(error: &NSError) -> String {
        let message = error.localizedDescription().to_string();
        if message.is_empty() {
            "Unknown speech recognition error".into()
        } else {
            message
        }
    }

    fn run_session(app: &AppHandle, stop_rx: &Receiver<()>) -> Outcome {
        if let Err(outcome) = ensure_speech(stop_rx) {
            return outcome;
        }
        if let Err(outcome) = ensure_microphone(stop_rx) {
            return outcome;
        }
        let Some(recognizer) = (unsafe { SFSpeechRecognizer::init(SFSpeechRecognizer::alloc()) })
        else {
            return Outcome::Failed("No speech recognizer is available for this language.".into());
        };
        if !unsafe { recognizer.isAvailable() } {
            return Outcome::Failed(
                "Speech recognition is unavailable right now. Check your connection and try again."
                    .into(),
            );
        }

        let request = unsafe {
            SFSpeechAudioBufferRecognitionRequest::init(
                SFSpeechAudioBufferRecognitionRequest::alloc(),
            )
        };
        unsafe {
            request.setShouldReportPartialResults(true);
            if recognizer.supportsOnDeviceRecognition() {
                request.setRequiresOnDeviceRecognition(true);
            }
        }

        let (result_tx, result_rx) = mpsc::channel();
        let result_handler: RcBlock<dyn Fn(*mut SFSpeechRecognitionResult, *mut NSError)> =
            RcBlock::new(
                move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
                    if !error.is_null() {
                        let message = unsafe { error.as_ref() }
                            .map(error_text)
                            .unwrap_or_else(|| "Speech recognition failed".into());
                        let _ = result_tx.send(Recognition::Error(message));
                        return;
                    }
                    let Some(result) = (unsafe { result.as_ref() }) else {
                        return;
                    };
                    let text = unsafe { result.bestTranscription().formattedString().to_string() };
                    let is_final = unsafe { result.isFinal() };
                    let _ = result_tx.send(if is_final {
                        Recognition::Final(text)
                    } else {
                        Recognition::Partial(text)
                    });
                },
            );
        let task = unsafe {
            recognizer.recognitionTaskWithRequest_resultHandler(&request, &result_handler)
        };

        let engine = unsafe { AVAudioEngine::init(AVAudioEngine::alloc()) };
        let input = unsafe { engine.inputNode() };
        let format = unsafe { input.outputFormatForBus(0) };
        let tap_request = request.clone();
        let meter = Arc::new(AtomicU32::new(0));
        let tap_meter = meter.clone();
        let tap: RcBlock<dyn Fn(NonNull<AVAudioPCMBuffer>, NonNull<AVAudioTime>)> = RcBlock::new(
            move |buffer: NonNull<AVAudioPCMBuffer>, _when: NonNull<AVAudioTime>| {
                // EXTERNAL(AVAudioPCMBuffer): The PCM storage belongs to this tap. Only pass a scalar to the UI thread.
                unsafe {
                    let pcm = buffer.as_ref();
                    let frames = pcm.frameLength() as usize;
                    if let Some(channel) = pcm.floatChannelData().as_ref().filter(|_| frames > 0) {
                        let samples = std::slice::from_raw_parts(channel.as_ptr(), frames);
                        let power = samples.iter().map(|x| x * x).sum::<f32>() / frames as f32;
                        tap_meter.store((power.sqrt() * 7.).min(1.).to_bits(), Ordering::Relaxed);
                    }
                    tap_request.appendAudioPCMBuffer(pcm);
                }
            },
        );
        unsafe {
            input.installTapOnBus_bufferSize_format_block(
                0,
                1024,
                Some(&format),
                RcBlock::as_ptr(&tap),
            );
            engine.prepare();
        }
        if let Err(error) = unsafe { engine.startAndReturnError() } {
            unsafe { input.removeTapOnBus(0) };
            return Outcome::Failed(format!(
                "Could not start the microphone: {}",
                error_text(&error)
            ));
        }

        emit(
            app,
            DictationEvent::Status {
                status: "listening",
            },
        );
        capture_loop(
            app,
            stop_rx,
            &result_rx,
            &meter,
            Capture {
                input,
                engine,
                request,
                task,
                stopped: false,
            },
        )
    }

    fn capture_loop(
        app: &AppHandle,
        stop_rx: &Receiver<()>,
        results: &Receiver<Recognition>,
        meter: &AtomicU32,
        mut capture: Capture,
    ) -> Outcome {
        let mut last = String::new();
        let mut last_level = Instant::now();
        loop {
            if last_level.elapsed() >= POLL {
                emit(
                    app,
                    DictationEvent::Level {
                        level: f32::from_bits(meter.load(Ordering::Relaxed)),
                    },
                );
                last_level = Instant::now();
            }
            match results.recv_timeout(POLL) {
                Ok(Recognition::Partial(text)) => {
                    last = text.clone();
                    emit(app, DictationEvent::Partial { text });
                }
                Ok(Recognition::Final(text)) => return Outcome::Final(text),
                Ok(Recognition::Error(message)) => return Outcome::Failed(message),
                Err(RecvTimeoutError::Disconnected) => return Outcome::Final(last),
                Err(RecvTimeoutError::Timeout) => {}
            }
            if stop_requested(stop_rx) {
                emit(
                    app,
                    DictationEvent::Status {
                        status: "finishing",
                    },
                );
                capture.stop();
                return drain(results, last);
            }
        }
    }

    // EXTERNAL(macOS): `SFSpeechRecognizer` emits its final transcript asynchronously after
    // `endAudio`, requiring a brief grace wait before finalizing.
    fn drain(results: &Receiver<Recognition>, mut last: String) -> Outcome {
        let deadline = Instant::now() + FINAL_WAIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Outcome::Final(last);
            }
            match results.recv_timeout(left.min(POLL)) {
                Ok(Recognition::Final(text)) => return Outcome::Final(text),
                Ok(Recognition::Partial(text)) => last = text,
                Ok(Recognition::Error(message)) => return Outcome::Failed(message),
                Err(RecvTimeoutError::Disconnected) => return Outcome::Final(last),
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn dictation_start(app: tauri::AppHandle) -> Result<(), String> {
    macos::start(app)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn dictation_stop() {
    macos::stop()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn dictation_start() -> Result<(), String> {
    Err("Dictation is only available on macOS".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn dictation_stop() {}
