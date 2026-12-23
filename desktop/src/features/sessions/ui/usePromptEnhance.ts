import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  canRunHarnessTextPrompt,
  pickTextHarness,
  runHarnessTextPrompt,
} from "../../../integrations/harness";
import type { HarnessId } from "../model/session";
import {
  PROMPT_ENHANCE_MAX_INPUT_CHARS,
  PROMPT_ENHANCE_TIMEOUT_MS,
  buildPromptEnhancePrompt,
  promptEnhanceTextRequest,
  sanitizeEnhancedPrompt,
} from "../model/promptEnhance";

export interface PromptEnhanceRequest {
  readonly harness: HarnessId;
  readonly cwd: string;
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
  readonly providerAccountId?: string;
}

export type PromptEnhanceOutcome =
  | { readonly kind: "enhanced"; readonly text: string; readonly local?: boolean }
  | { readonly kind: "unchanged" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly message: string };

export interface UsePromptEnhanceResult {
  readonly status: "idle" | "enhancing" | "error";
  readonly error: string | null;
  readonly canEnhance: boolean;
  readonly enhance: (draft: string) => Promise<PromptEnhanceOutcome>;
  readonly cancel: () => void;
  readonly clearError: () => void;
}

function resolveEnhanceHarness(preferred: HarnessId): HarnessId | null {
  if (canRunHarnessTextPrompt(preferred)) return preferred;
  const fallback = pickTextHarness(preferred);
  if (fallback !== preferred && canRunHarnessTextPrompt(fallback)) return fallback;
  return null;
}

function providerFailureDetail(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== "number" || status < 400) return null;
  const message = error.message.replace(/\s+/g, " ").trim();
  if (!message || /^(?:opencode\s+)?http\s+\d+$/i.test(message)) return null;
  return message.length > 280 ? `${message.slice(0, 279).trimEnd()}…` : message;
}

function quotaExceeded(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    (error as { status?: unknown }).status === 429 ||
    /free usage limit|rate[ _-]?limit|quota exceeded|insufficient_quota|too many requests/i.test(error.message)
  );
}

function failureMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/timeout|timed out/i.test(text)) {
    return "Prompt enhancement timed out. Try again.";
  }
  if (
    /^by-the-way request cancelled$/i.test(text.trim()) ||
    (error instanceof Error && error.name === "AbortError") ||
    /\b(?:request|operation|signal)\b[^.]*\babort(?:ed)?\b/i.test(text)
  ) {
    return "Prompt enhancement was cancelled.";
  }
  const providerDetail = providerFailureDetail(error);
  if (providerDetail) return `Couldn't enhance the prompt: ${providerDetail}`;
  return "Couldn't enhance the prompt. Check your provider connection and try again.";
}

export function usePromptEnhance(
  request: PromptEnhanceRequest | null,
): UsePromptEnhanceResult {
  const [status, setStatus] = useState<"idle" | "enhancing" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(request);
  requestRef.current = request;
  const controllerRef = useRef<AbortController | null>(null);
  const activeRef = useRef<symbol | null>(null);

  useEffect(() => {
    return () => {
      activeRef.current = null;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    const controller = controllerRef.current;
    activeRef.current = null;
    controllerRef.current = null;
    controller?.abort();
    setStatus((current) => (current === "enhancing" ? "idle" : current));
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setStatus((current) => (current === "error" ? "idle" : current));
  }, []);

  const enhance = useCallback(async (draft: string): Promise<PromptEnhanceOutcome> => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) return { kind: "unchanged" };
    if (trimmed.length > PROMPT_ENHANCE_MAX_INPUT_CHARS) {
      const message = "This prompt is too long to enhance.";
      setError(message);
      setStatus("error");
      return { kind: "failed", message };
    }
    const config = requestRef.current;
    const harness = config ? resolveEnhanceHarness(config.harness) : null;
    if (!config || !harness) {
      const message = "Prompt enhancement isn't available for this provider.";
      setError(message);
      setStatus("error");
      return { kind: "failed", message };
    }
    if (controllerRef.current) return { kind: "cancelled" };

    const controller = new AbortController();
    const owner = Symbol("prompt-enhance");
    controllerRef.current = controller;
    activeRef.current = owner;
    setStatus("enhancing");
    setError(null);

    const text =
      harness === config.harness
        ? promptEnhanceTextRequest({
            harness,
            model: config.model,
            modelSettings: config.modelSettings,
            providerAccountId: config.providerAccountId,
          })
        : promptEnhanceTextRequest({ harness });

    try {
      let local = false;
      const raw = await runHarnessTextPrompt({
        harness,
        cwd: config.cwd,
        providerAccountId:
          harness === config.harness ? config.providerAccountId : undefined,
        model: text.model,
        modelSettings: text.modelSettings,
        ephemeral: true,
        noTools: true,
        prompt: buildPromptEnhancePrompt({ draft: trimmed }),
        timeoutMs: PROMPT_ENHANCE_TIMEOUT_MS,
        signal: controller.signal,
      }).catch(async (error: unknown) => {
        if (controller.signal.aborted || !quotaExceeded(error)) throw error;
        // Never retry a quota refusal on a different account or paid model.
        const rewrite = await invoke<string | null>("enhance_prompt_locally", {
          draft: trimmed,
        }).catch(() => null);
        if (!rewrite?.trim()) throw error;
        local = true;
        return rewrite;
      });
      if (activeRef.current !== owner) return { kind: "cancelled" };
      activeRef.current = null;
      controllerRef.current = null;
      setStatus("idle");
      const enhanced = sanitizeEnhancedPrompt(raw, trimmed);
      if (enhanced === null) return { kind: "unchanged" };
      return { kind: "enhanced", text: enhanced, ...(local ? { local } : {}) };
    } catch (err) {
      if (activeRef.current !== owner) return { kind: "cancelled" };
      activeRef.current = null;
      controllerRef.current = null;
      if (controller.signal.aborted) {
        setStatus("idle");
        setError(null);
        return { kind: "cancelled" };
      }
      const message = failureMessage(err);
      setStatus("error");
      setError(message);
      return { kind: "failed", message };
    }
  }, []);

  const canEnhance =
    request !== null && resolveEnhanceHarness(request.harness) !== null;

  return { status, error, canEnhance, enhance, cancel, clearError };
}
