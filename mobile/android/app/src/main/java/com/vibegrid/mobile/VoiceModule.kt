package com.vibegrid.mobile

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.vibegrid.mobile.specs.NativeVoiceSpec

class VoiceModule(private val context: ReactApplicationContext) :
  NativeVoiceSpec(context), RecognitionListener, LifecycleEventListener {
  private var recognizer: SpeechRecognizer? = null

  init {
    context.addLifecycleEventListener(this)
  }

  private fun local() =
    Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

  override fun onDevice(promise: Promise) = promise.resolve(local())

  override fun start(locale: String, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      release()
      if (!local() && !SpeechRecognizer.isRecognitionAvailable(context)) {
        promise.reject("voice_missing", "This phone has no speech recognition")
        return@runOnUiThread
      }
      try {
        val next =
          if (Build.VERSION.SDK_INT >= 31 && local())
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
          else SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = next
        next.setRecognitionListener(this)
        next.startListening(
          Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(
              RecognizerIntent.EXTRA_LANGUAGE_MODEL,
              RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
            )
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            if (locale.isNotEmpty()) putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
          }
        )
        promise.resolve(null)
      } catch (error: RuntimeException) {
        release()
        promise.reject("voice_failed", "Speech recognition could not start")
      }
    }
  }

  override fun stop() {
    UiThreadUtil.runOnUiThread { recognizer?.stopListening() }
  }

  override fun cancel() {
    UiThreadUtil.runOnUiThread { release() }
  }

  private fun release() {
    recognizer?.cancel()
    recognizer?.destroy()
    recognizer = null
  }

  private fun send(kind: String, text: String) =
    emitOnVoice(
      Arguments.createMap().apply {
        putString("kind", kind)
        putString("text", text)
      }
    )

  private fun best(results: Bundle?) =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

  override fun onPartialResults(results: Bundle?) =
    best(results).let { if (it.isNotEmpty()) send("partial", it) }

  override fun onResults(results: Bundle?) {
    send("final", best(results))
    release()
  }

  override fun onError(code: Int) {
    send("error", code.toString())
    release()
  }

  override fun onRmsChanged(level: Float) = send("level", level.toString())

  override fun onReadyForSpeech(params: Bundle?) = Unit

  override fun onBeginningOfSpeech() = Unit

  override fun onBufferReceived(buffer: ByteArray?) = Unit

  override fun onEndOfSpeech() = Unit

  override fun onEvent(type: Int, params: Bundle?) = Unit

  override fun onHostResume() = Unit

  override fun onHostPause() {
    if (recognizer == null) return
    release()
    send("error", "paused")
  }

  override fun onHostDestroy() = release()

  override fun invalidate() {
    context.removeLifecycleEventListener(this)
    UiThreadUtil.runOnUiThread { release() }
    super.invalidate()
  }
}
