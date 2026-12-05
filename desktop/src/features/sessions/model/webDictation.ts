export const DICTATION_UNSUPPORTED_REASON =
  "Speech recognition is not supported by this browser or webview.";

export type WebSpeechRecognitionResult = {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: { readonly transcript: string } | undefined;
};

export type WebSpeechRecognitionEvent = {
  readonly resultIndex: number;
  readonly results: ArrayLike<WebSpeechRecognitionResult>;
};

export type WebSpeechRecognitionErrorEvent = {
  readonly error: string;
  readonly message?: string;
};

export type WebSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((event: Event) => void) | null;
  onresult: ((event: WebSpeechRecognitionEvent) => void) | null;
  onerror: ((event: WebSpeechRecognitionErrorEvent) => void) | null;
  onend: ((event: Event) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export type WebSpeechRecognitionConstructor = new () => WebSpeechRecognition;

export type WebDictationHandlers = {
  onStart: () => void;
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
};

export type WebDictationSession = {
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionGlobal = typeof globalThis & {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
};

export function findWebSpeechRecognitionConstructor(): WebSpeechRecognitionConstructor | null {
  const speech = globalThis as SpeechRecognitionGlobal;
  if (typeof speech.SpeechRecognition === "function") {
    return speech.SpeechRecognition as WebSpeechRecognitionConstructor;
  }
  if (typeof speech.webkitSpeechRecognition === "function") {
    return speech.webkitSpeechRecognition as WebSpeechRecognitionConstructor;
  }
  return null;
}

export function mapSpeechRecognitionError(error: unknown): string {
  const code =
    typeof error === "string"
      ? error
      : typeof error === "object" && error !== null
        ? "error" in error && typeof error.error === "string"
          ? error.error
          : "name" in error && typeof error.name === "string"
            ? error.name
            : ""
        : "";
  switch (code) {
    case "not-allowed":
    case "NotAllowedError":
      return "Microphone access is blocked. Allow microphone access and try again.";
    case "service-not-allowed":
    case "ServiceNotAllowedError":
      return "Browser speech recognition is unavailable. Check browser permissions and try again.";
    case "network":
    case "NetworkError":
      return "Speech recognition needs a network connection. Check your connection and try again.";
    case "audio-capture":
      return "No microphone is available. Check your microphone and try again.";
    case "no-speech":
      return "No speech was detected. Try again.";
    case "language-not-supported":
      return "The selected speech language is not supported by this browser.";
    default:
      return "Browser speech recognition failed. Try again.";
  }
}

/** A dependency-free adapter around the browser's optional Web Speech API. */
export function createWebDictation(
  handlers: WebDictationHandlers,
  Constructor?: WebSpeechRecognitionConstructor | null,
): WebDictationSession {
  let recognition: WebSpeechRecognition | null = null;
  let active = false;
  let finalDelivered = false;

  const detach = () => {
    if (!recognition) return;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition = null;
  };

  const fail = (error: unknown) => {
    if (!active) return;
    active = false;
    detach();
    handlers.onError(mapSpeechRecognitionError(error));
  };

  return {
    start() {
      if (active) return;
      const SpeechRecognition =
        Constructor === undefined
          ? findWebSpeechRecognitionConstructor()
          : Constructor;
      if (!SpeechRecognition) {
        handlers.onError(DICTATION_UNSUPPORTED_REASON);
        return;
      }
      try {
        recognition = new SpeechRecognition();
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.onstart = () => {
          if (active) handlers.onStart();
        };
        recognition.onresult = (event) => {
          if (!active || finalDelivered) return;
          let finalText = "";
          let partialText = "";
          for (
            let index = event.resultIndex;
            index < event.results.length;
            index += 1
          ) {
            const result = event.results[index];
            const transcript = result?.[0]?.transcript ?? "";
            if (result?.isFinal) finalText += transcript;
            else partialText += transcript;
          }
          if (finalText.trim()) {
            finalDelivered = true;
            handlers.onPartial("");
            handlers.onFinal(finalText.trim());
          } else if (partialText) {
            handlers.onPartial(partialText);
          }
        };
        recognition.onerror = (event) => {
          if (!active) return;
          if (event.error === "aborted") {
            active = false;
            detach();
            handlers.onEnd();
            return;
          }
          fail(event);
        };
        recognition.onend = () => {
          if (!active) return;
          active = false;
          detach();
          handlers.onEnd();
        };
        active = true;
        finalDelivered = false;
        recognition.start();
      } catch (error) {
        active = false;
        detach();
        handlers.onError(mapSpeechRecognitionError(error));
      }
    },

    stop() {
      if (!active || !recognition) return;
      const current = recognition;
      try {
        current.stop();
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "name" in error &&
          error.name === "InvalidStateError"
        ) {
          active = false;
          detach();
          try {
            current.abort();
          } catch {
            // The browser may already have rejected the pending start.
          }
          handlers.onEnd();
          return;
        }
        fail(error);
      }
    },

    abort() {
      if (!active) return;
      const current = recognition;
      active = false;
      detach();
      try {
        current?.abort();
      } catch {
        // Aborting an already-finished recognition is harmless.
      }
    },
  };
}
