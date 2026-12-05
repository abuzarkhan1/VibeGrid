import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWebDictation,
  mapSpeechRecognitionError,
  type WebDictationHandlers,
  type WebSpeechRecognition,
  type WebSpeechRecognitionConstructor,
  type WebSpeechRecognitionErrorEvent,
  type WebSpeechRecognitionEvent,
} from "./webDictation";

class FakeSpeechRecognition implements WebSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];

  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: ((event: Event) => void) | null = null;
  onresult: ((event: WebSpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: WebSpeechRecognitionErrorEvent) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  start() {
    this.startCalls += 1;
  }

  stop() {
    this.stopCalls += 1;
  }

  abort() {
    this.abortCalls += 1;
  }

  emitStart() {
    this.onstart?.(new Event("start"));
  }

  emitResults(
    results: Array<{ transcript: string; isFinal: boolean }>,
    resultIndex = 0,
  ) {
    this.onresult?.({
      resultIndex,
      results: results.map(({ transcript, isFinal }) =>
        Object.assign([{ transcript }], { isFinal }),
      ),
    } as unknown as WebSpeechRecognitionEvent);
  }

  emitError(error: string) {
    this.onerror?.({ error } as WebSpeechRecognitionErrorEvent);
  }

  emitEnd() {
    this.onend?.(new Event("end"));
  }
}

function createHandlers(): WebDictationHandlers {
  return {
    onStart: vi.fn(),
    onPartial: vi.fn(),
    onFinal: vi.fn(),
    onError: vi.fn(),
    onEnd: vi.fn(),
  };
}

function latestRecognition() {
  return FakeSpeechRecognition.instances[
    FakeSpeechRecognition.instances.length - 1
  ];
}

beforeEach(() => {
  FakeSpeechRecognition.instances = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createWebDictation", () => {
  it("configures one-shot recognition and relays its lifecycle", () => {
    const handlers = createHandlers();
    const session = createWebDictation(
      handlers,
      FakeSpeechRecognition as WebSpeechRecognitionConstructor,
    );

    session.start();
    const recognition = latestRecognition();
    expect(recognition.continuous).toBe(false);
    expect(recognition.interimResults).toBe(true);
    expect(recognition.maxAlternatives).toBe(1);

    recognition.emitStart();
    recognition.emitEnd();
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it("shows partial speech and inserts a repeated final result only once", () => {
    const handlers = createHandlers();
    const session = createWebDictation(
      handlers,
      FakeSpeechRecognition as WebSpeechRecognitionConstructor,
    );
    session.start();
    const recognition = latestRecognition();

    recognition.emitResults([{ transcript: "hello", isFinal: false }]);
    expect(handlers.onPartial).toHaveBeenLastCalledWith("hello");

    recognition.emitResults([{ transcript: "hello world", isFinal: true }]);
    expect(handlers.onFinal).toHaveBeenCalledExactlyOnceWith("hello world");
    expect(handlers.onPartial).toHaveBeenLastCalledWith("");

    recognition.emitResults([{ transcript: "hello world", isFinal: true }]);
    recognition.emitEnd();
    expect(handlers.onFinal).toHaveBeenCalledTimes(1);
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
  });

  it("stops and aborts the browser session and ignores late results", () => {
    const handlers = createHandlers();
    const session = createWebDictation(
      handlers,
      FakeSpeechRecognition as WebSpeechRecognitionConstructor,
    );
    session.start();
    const recognition = latestRecognition();

    session.stop();
    expect(recognition.stopCalls).toBe(1);
    session.abort();
    expect(recognition.abortCalls).toBe(1);

    recognition.emitResults([{ transcript: "late", isFinal: true }]);
    recognition.emitError("network");
    recognition.emitEnd();
    expect(handlers.onFinal).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });

  it("aborts cleanly when stop races the browser start event", () => {
    class PendingRecognition extends FakeSpeechRecognition {
      override stop() {
        const failure = new Error("not started");
        failure.name = "InvalidStateError";
        throw failure;
      }
    }
    const handlers = createHandlers();
    const session = createWebDictation(
      handlers,
      PendingRecognition as WebSpeechRecognitionConstructor,
    );
    session.start();

    session.stop();

    expect(latestRecognition().abortCalls).toBe(1);
    expect(handlers.onEnd).toHaveBeenCalledTimes(1);
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it("uses webkitSpeechRecognition when the standard constructor is absent", () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("webkitSpeechRecognition", FakeSpeechRecognition);
    const handlers = createHandlers();

    createWebDictation(handlers).start();

    expect(latestRecognition().startCalls).toBe(1);
  });

  it("reports a missing browser API instead of starting native dictation", () => {
    vi.stubGlobal("SpeechRecognition", undefined);
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    const handlers = createHandlers();

    createWebDictation(handlers).start();

    expect(handlers.onError).toHaveBeenCalledWith(
      "Speech recognition is not supported by this browser or webview.",
    );
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
  });

  it.each([
    [
      "not-allowed",
      "Microphone access is blocked. Allow microphone access and try again.",
    ],
    [
      "service-not-allowed",
      "Browser speech recognition is unavailable. Check browser permissions and try again.",
    ],
    [
      "network",
      "Speech recognition needs a network connection. Check your connection and try again.",
    ],
    [
      "audio-capture",
      "No microphone is available. Check your microphone and try again.",
    ],
    ["no-speech", "No speech was detected. Try again."],
    [
      "language-not-supported",
      "The selected speech language is not supported by this browser.",
    ],
    ["unknown", "Browser speech recognition failed. Try again."],
  ])("maps the %s browser error", (code, message) => {
    const handlers = createHandlers();
    const session = createWebDictation(
      handlers,
      FakeSpeechRecognition as WebSpeechRecognitionConstructor,
    );
    session.start();

    latestRecognition().emitError(code);

    expect(handlers.onError).toHaveBeenCalledExactlyOnceWith(message);
  });

  it.each([
    [
      "NotAllowedError",
      "Microphone access is blocked. Allow microphone access and try again.",
    ],
    [
      "ServiceNotAllowedError",
      "Browser speech recognition is unavailable. Check browser permissions and try again.",
    ],
    [
      "NetworkError",
      "Speech recognition needs a network connection. Check your connection and try again.",
    ],
  ])("maps a thrown %s from start", (name, message) => {
    class ThrowingRecognition extends FakeSpeechRecognition {
      override start() {
        const failure = new Error("start failed");
        failure.name = name;
        throw failure;
      }
    }
    const handlers = createHandlers();

    createWebDictation(
      handlers,
      ThrowingRecognition as WebSpeechRecognitionConstructor,
    ).start();

    expect(handlers.onError).toHaveBeenCalledExactlyOnceWith(message);
  });

  it("maps thrown permission, service, and network errors by name", () => {
    expect(mapSpeechRecognitionError({ name: "NotAllowedError" })).toBe(
      "Microphone access is blocked. Allow microphone access and try again.",
    );
    expect(mapSpeechRecognitionError({ name: "ServiceNotAllowedError" })).toBe(
      "Browser speech recognition is unavailable. Check browser permissions and try again.",
    );
    expect(mapSpeechRecognitionError({ name: "NetworkError" })).toBe(
      "Speech recognition needs a network connection. Check your connection and try again.",
    );
  });
});
