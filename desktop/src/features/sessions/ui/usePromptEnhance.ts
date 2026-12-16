// The request lifecycle behind the composer's "Enhance prompt" button: one
// isolated, ephemeral text prompt for the current draft, cancellable at any
// time, with the result sanitized before it is handed back to the composer.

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
  /** The chat's own provider account, so enhancement bills the chat's login. */
  readonly providerAccountId?: string;
}

export type PromptEnhanceOutcome =
  | { readonly kind: "enhanced"; readonly text: string }
  | { readonly kind: "unchanged" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly message: string };

export interface UsePromptEnhanceResult {
  readonly status: "idle" | "enhancing" | "error";
  readonly error: string | null;
  /** Whether a live text runner can serve this chat's harness. */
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
  return "Couldn't enhance the prompt. Check your provider connection and try again.";
}

export function usePromptEnhance(
  request: PromptEnhanceRequest | null,
): UsePromptEnhanceResult {
  const [status, setStatus] = useState<"idle" | "enhancing" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  // Always read the freshest provider config at click time.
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
    // One request at a time: a second click while the first runs is ignored.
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
      const raw = await runHarnessTextPrompt({
        harness,
        cwd: config.cwd,
        // A fallback runner uses its own login, not the chat's provider account.
        providerAccountId:
          harness === config.harness ? config.providerAccountId : undefined,
        model: text.model,
        modelSettings: text.modelSettings,
        // Throwaway request: it never resumes or creates a saved thread.
        ephemeral: true,
        prompt: buildPromptEnhancePrompt({ draft: trimmed }),
        timeoutMs: PROMPT_ENHANCE_TIMEOUT_MS,
        signal: controller.signal,
      });
      if (activeRef.current !== owner) return { kind: "cancelled" };
      activeRef.current = null;
      controllerRef.current = null;
      setStatus("idle");
      const enhanced = sanitizeEnhancedPrompt(raw, trimmed);
      if (enhanced === null) return { kind: "unchanged" };
      return { kind: "enhanced", text: enhanced };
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
