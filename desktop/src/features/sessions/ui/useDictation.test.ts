// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Event } from "@tauri-apps/api/event";
import { useDictation, type DictationEvent } from "./useDictation";

const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: native.listen }));

class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];

  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: ((event: Event) => void) | null = null;
  onresult:
    | ((event: {
        resultIndex: number;
        results: Array<{ transcript: string; isFinal: boolean }>;
      }) => void)
    | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  emitStart() {
    this.onstart?.(new Event("start"));
  }

  emitResults(results: Array<{ transcript: string; isFinal: boolean }>) {
    this.onresult?.({
      resultIndex: 0,
      results: results.map(({ transcript, isFinal }) =>
        Object.assign([{ transcript }], { isFinal }),
      ),
    });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitEnd() {
    this.onend?.(new Event("end"));
  }
}

let container: HTMLDivElement;
let root: Root;
let handlers: Array<(event: Event<DictationEvent>) => void>;
let unlisten: ReturnType<typeof vi.fn>;
let finals: string[];
let state: ReturnType<typeof useDictation>;

function Harness({ onFinal }: { onFinal: (text: string) => void }) {
  state = useDictation(onFinal);
  return null;
}

async function mount() {
  await act(async () => {
    root.render(
      createElement(Harness, { onFinal: (text) => finals.push(text) }),
    );
  });
  await act(async () => {});
}

function emit(payload: DictationEvent) {
  for (const handler of handlers) {
    handler({ id: 1, event: "dictation:event", payload });
  }
}

function useWebSpeech(platform = "Win32") {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
}

function latestRecognition() {
  return FakeSpeechRecognition.instances[
    FakeSpeechRecognition.instances.length - 1
  ];
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.stubGlobal("SpeechRecognition", undefined);
  vi.stubGlobal("webkitSpeechRecognition", undefined);
  FakeSpeechRecognition.instances = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  handlers = [];
  unlisten = vi.fn();
  finals = [];
  native.invoke.mockReset().mockResolvedValue(undefined);
  native.listen.mockReset().mockImplementation(async (_event, handler) => {
    handlers.push(handler);
    return unlisten;
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("starts, relays partial text, and hands the final transcript over", async () => {
  await mount();
  expect(state.capability).toMatchObject({
    supported: true,
    provider: "native",
  });
  await act(async () => {
    state.toggle();
  });
  expect(native.invoke).toHaveBeenCalledWith("dictation_start");
  expect(state.status).toBe("starting");

  await act(async () => {
    emit({ kind: "status", status: "listening" });
  });
  expect(state.status).toBe("listening");

  await act(async () => {
    emit({ kind: "level", level: 0.42 });
    emit({ kind: "partial", text: "hello" });
  });
  expect(state.level).toBe(0.42);
  expect(state.partial).toBe("hello");

  await act(async () => {
    emit({ kind: "final", text: "hello world" });
  });
  expect(finals).toEqual(["hello world"]);
  expect(state.status).toBe("idle");
  expect(state.partial).toBe("");
});

it("stops a listening session and waits in finishing", async () => {
  await mount();
  await act(async () => {
    state.toggle();
  });
  await act(async () => {
    emit({ kind: "status", status: "listening" });
  });

  await act(async () => {
    state.toggle();
  });
  expect(native.invoke).toHaveBeenCalledWith("dictation_stop");
  expect(state.status).toBe("finishing");

  await act(async () => {
    emit({ kind: "final", text: "done" });
  });
  expect(state.status).toBe("idle");
  expect(finals).toEqual(["done"]);
});

it("surfaces a backend error and returns to idle", async () => {
  await mount();
  await act(async () => {
    state.toggle();
  });
  await act(async () => {
    emit({ kind: "error", message: "Microphone access is off" });
  });
  expect(state.error).toBe("Microphone access is off");
  expect(state.status).toBe("idle");
});

it("surfaces a start failure", async () => {
  native.invoke.mockRejectedValueOnce(new Error("no backend"));
  await mount();
  await act(async () => {
    state.toggle();
  });
  expect(state.error).toContain("no backend");
  expect(state.status).toBe("idle");
});

it("ignores events before a session and after the final one", async () => {
  await mount();
  await act(async () => {
    emit({ kind: "partial", text: "stray" });
    emit({ kind: "final", text: "stray" });
  });
  expect(state.partial).toBe("");
  expect(finals).toEqual([]);
});

it("unsubscribes and stops an active session on unmount", async () => {
  await mount();
  await act(async () => {
    state.toggle();
  });
  await act(async () => {
    emit({ kind: "status", status: "listening" });
  });

  act(() => root.unmount());
  root = createRoot(container);
  expect(unlisten).toHaveBeenCalled();
  expect(native.invoke).toHaveBeenCalledWith("dictation_stop");
});

it("aborts a native session and ignores its late final event", async () => {
  await mount();
  await act(async () => state.toggle());
  await act(async () => emit({ kind: "status", status: "listening" }));

  await act(async () => state.abort());
  expect(native.invoke).toHaveBeenCalledWith("dictation_stop");
  expect(state.status).toBe("idle");

  await act(async () => emit({ kind: "final", text: "late" }));
  expect(finals).toEqual([]);
});

it("does not start native dictation after unmounting during listener setup", async () => {
  let resolveListener!: (stop: () => void) => void;
  native.listen.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveListener = resolve;
      }),
  );
  await mount();
  await act(async () => state.toggle());

  act(() => root.unmount());
  root = createRoot(container);
  await act(async () => resolveListener(unlisten));

  expect(unlisten).toHaveBeenCalled();
  expect(native.invoke).not.toHaveBeenCalledWith("dictation_start");
});

it("uses browser speech on Windows without invoking the native bridge", async () => {
  useWebSpeech();
  await mount();
  expect(state.capability).toMatchObject({
    supported: true,
    provider: "web",
  });

  await act(async () => state.toggle());
  const recognition = latestRecognition();
  expect(recognition.start).toHaveBeenCalledTimes(1);
  expect(native.invoke).not.toHaveBeenCalled();
  expect(native.listen).not.toHaveBeenCalled();

  await act(async () => recognition.emitStart());
  expect(state.status).toBe("listening");
  await act(async () =>
    recognition.emitResults([{ transcript: "hello", isFinal: false }]),
  );
  expect(state.partial).toBe("hello");

  await act(async () =>
    recognition.emitResults([{ transcript: "hello world", isFinal: true }]),
  );
  expect(finals).toEqual(["hello world"]);
  expect(state.status).toBe("idle");

  await act(async () =>
    recognition.emitResults([{ transcript: "hello world", isFinal: true }]),
  );
  expect(finals).toEqual(["hello world"]);
});

it("stops browser dictation and returns to idle when recognition ends", async () => {
  useWebSpeech();
  await mount();
  await act(async () => state.toggle());
  const recognition = latestRecognition();
  await act(async () => recognition.emitStart());

  await act(async () => state.stop());
  expect(recognition.stop).toHaveBeenCalledTimes(1);
  expect(state.status).toBe("finishing");

  await act(async () => recognition.emitEnd());
  expect(state.status).toBe("idle");
  expect(state.partial).toBe("");
});

it("aborts browser dictation and ignores late speech and errors", async () => {
  useWebSpeech();
  await mount();
  await act(async () => state.toggle());
  const recognition = latestRecognition();

  await act(async () => state.abort());
  expect(recognition.abort).toHaveBeenCalledTimes(1);
  expect(state.status).toBe("idle");

  await act(async () => {
    recognition.emitResults([{ transcript: "late", isFinal: true }]);
    recognition.emitError("network");
  });
  expect(finals).toEqual([]);
  expect(state.error).toBeNull();
});

it("aborts browser dictation on unmount", async () => {
  useWebSpeech();
  await mount();
  await act(async () => state.toggle());
  const recognition = latestRecognition();

  act(() => root.unmount());
  root = createRoot(container);
  expect(recognition.abort).toHaveBeenCalledTimes(1);
  expect(native.invoke).not.toHaveBeenCalledWith("dictation_stop");

  await act(async () =>
    recognition.emitResults([{ transcript: "late", isFinal: true }]),
  );
  expect(finals).toEqual([]);
});

it("maps a browser network failure to a concise dictation error", async () => {
  useWebSpeech();
  await mount();
  await act(async () => state.toggle());

  await act(async () => latestRecognition().emitError("network"));

  expect(state.error).toBe(
    "Speech recognition needs a network connection. Check your connection and try again.",
  );
  expect(state.status).toBe("idle");
});

it("keeps unsupported platforms idle and reports the capability reason", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  await mount();

  expect(state.capability).toMatchObject({ supported: false, provider: null });
  await act(async () => state.toggle());

  expect(state.status).toBe("idle");
  expect(state.error).toBe(
    "Speech recognition is not supported by this browser or webview.",
  );
  expect(native.invoke).not.toHaveBeenCalled();
  expect(native.listen).not.toHaveBeenCalled();
});
