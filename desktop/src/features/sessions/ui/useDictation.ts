import { signatureFeedback } from "../../themes/signature/feedback";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { unlistenQuietly } from "../../../platform/tauri/events";
import {
  detectDictationCapability,
  type DictationCapability,
} from "../model/dictationCapability";
import {
  createWebDictation,
  mapSpeechRecognitionError,
  type WebDictationSession,
} from "../model/webDictation";

export const DICTATION_EVENT = "dictation:event";

export type DictationStatus = "idle" | "starting" | "listening" | "finishing";

export type DictationEvent =
  | { kind: "status"; status: "listening" | "finishing" }
  | { kind: "level"; level: number }
  | { kind: "partial"; text: string }
  | { kind: "final"; text: string }
  | { kind: "error"; message: string };

export type Dictation = {
  capability: DictationCapability;
  status: DictationStatus;
  level?: number;
  partial: string;
  error: string | null;
  toggle: () => void;
  stop: () => void;
  abort: () => void;
  clearError: () => void;
};

export function useDictation(onFinal: (text: string) => void): Dictation {
  const [capability] = useState(() => detectDictationCapability());
  const [status, setStatus] = useState<DictationStatus>("idle");
  const [level,setLevel] = useState(0);
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const activeRef = useRef(false);
  const generationRef = useRef(0);
  const statusRef = useRef(status);
  statusRef.current = status;
  const previousStatus = useRef<DictationStatus>("idle");
  useEffect(() => {
    const before = previousStatus.current;
    previousStatus.current = status;
    if (status === "listening" && before !== status) signatureFeedback("recordStart");
    if (before === "listening" && status !== before) signatureFeedback("recordStop");
  }, [status]);
  const listenerRef = useRef<UnlistenFn | null>(null);
  const subscribingRef = useRef<Promise<void> | null>(null);
  const webSessionRef = useRef<WebDictationSession | null>(null);
  const disposedRef = useRef(false);

  const isCurrent = useCallback(
    (generation: number) =>
      !disposedRef.current &&
      activeRef.current &&
      generationRef.current === generation,
    [],
  );

  const finish = useCallback(() => {
    activeRef.current = false;
    generationRef.current += 1;
    webSessionRef.current = null;
    setStatus("idle");
    setPartial("");
  }, []);

  const fail = useCallback((message: string) => {
    activeRef.current = false;
    generationRef.current += 1;
    webSessionRef.current = null;
    setStatus("idle");
    setPartial("");
    setError(message);
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      const wasActive = activeRef.current;
      activeRef.current = false;
      generationRef.current += 1;
      unlistenQuietly(listenerRef.current ?? undefined);
      listenerRef.current = null;
      const webSession = webSessionRef.current;
      webSessionRef.current = null;
      if (webSession) {
        webSession.abort();
      } else if (wasActive) {
        void invoke("dictation_stop").catch(() => {});
      }
    };
  }, []);

  const ensureListener = useCallback(async () => {
    if (listenerRef.current) return;
    if (!subscribingRef.current) {
      subscribingRef.current = listen<DictationEvent>(
        DICTATION_EVENT,
        (event) => {
          if (!activeRef.current) return;
          const payload = event.payload;
          if (payload.kind === "level") {
            setLevel(payload.level);
          } else if (payload.kind === "status") {
            setStatus(payload.status);
          } else if (payload.kind === "partial") {
            setPartial(payload.text);
          } else if (payload.kind === "final") {
            finish();
            if (payload.text.trim()) onFinalRef.current(payload.text);
          } else {
            fail(payload.message);
          }
        },
      )
        .then((stop) => {
          if (disposedRef.current) unlistenQuietly(stop);
          else listenerRef.current = stop;
        })
        .catch((failure) => {
          subscribingRef.current = null;
          throw failure;
        });
    }
    await subscribingRef.current;
  }, [fail, finish]);

  const start = useCallback(() => {
    if (!capability.supported) {
      setError(capability.reason);
      return;
    }
    if (activeRef.current) return;
    const generation = ++generationRef.current;
    activeRef.current = true;
    setError(null);
    setPartial("");
    setLevel(0);
    setStatus("starting");

    if (capability.provider === "web") {
      try {
        const session = createWebDictation({
          onStart: () => {
            if (isCurrent(generation)) setStatus("listening");
          },
          onPartial: (text) => {
            if (isCurrent(generation)) setPartial(text);
          },
          onFinal: (text) => {
            if (!isCurrent(generation)) return;
            finish();
            if (text.trim()) onFinalRef.current(text);
          },
          onError: (message) => {
            if (isCurrent(generation)) fail(message);
          },
          onEnd: () => {
            if (isCurrent(generation)) finish();
          },
        });
        webSessionRef.current = session;
        session.start();
      } catch (failure) {
        if (isCurrent(generation)) {
          fail(mapSpeechRecognitionError(failure));
        }
      }
      return;
    }

    void (async () => {
      try {
        await ensureListener();
        if (!isCurrent(generation)) return;
        await invoke("dictation_start");
      } catch (failure) {
        if (!isCurrent(generation)) return;
        fail(String(failure));
      }
    })();
  }, [capability, ensureListener, fail, finish, isCurrent]);

  const abort = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    generationRef.current += 1;
    const webSession = webSessionRef.current;
    webSessionRef.current = null;
    setStatus("idle");
    setPartial("");
    if (webSession) {
      webSession.abort();
    } else if (capability.provider === "native") {
      void invoke("dictation_stop").catch(() => {});
    }
  }, [capability.provider]);

  const stop = useCallback(() => {
    const current = statusRef.current;
    if (current !== "starting" && current !== "listening") return;
    if (capability.provider === "web" && current === "starting") {
      abort();
      return;
    }
    setStatus("finishing");
    if (capability.provider === "web") {
      try {
        if (webSessionRef.current) webSessionRef.current.stop();
        else finish();
      } catch (failure) {
        if (activeRef.current) fail(mapSpeechRecognitionError(failure));
      }
      return;
    }
    void invoke("dictation_stop").catch((failure) => {
      if (!activeRef.current) return;
      fail(String(failure));
    });
  }, [abort, capability.provider, fail, finish]);

  const toggle = useCallback(() => {
    if (statusRef.current === "idle") start();
    else if (statusRef.current === "starting") abort();
    else if (statusRef.current === "listening") stop();
  }, [abort, start, stop]);

  const clearError = useCallback(() => setError(null), []);

  return {
    capability,
    level,
    status,
    partial,
    error,
    toggle,
    stop,
    abort,
    clearError,
  };
}
