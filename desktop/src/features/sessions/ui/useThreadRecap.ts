import { useEffect, useRef, useSyncExternalStore } from "react";
import { hasPendingApproval, type Block, type Session } from "../model/session";
import { isProviderFailureText } from "../model/plan";
import {
  deriveThreadRecapSource,
  resolveThreadRecapIdleMs,
  sanitizeThreadRecap,
  shouldGenerateThreadRecap,
  type ThreadRecapSource,
} from "../model/threadRecap";
import {
  beginThreadRecap,
  completeThreadRecap,
  failedRecapSignature,
  failThreadRecap,
  getThreadRecap,
  inFlightRecapSignature,
  isRecapSurfaceVisible,
  subscribeThreadRecaps,
  type ThreadRecapView,
} from "../model/threadRecapStore";
import { requestThreadRecap } from "../model/threadRecapTurn";

/** The stored recap for any session, for the environment panel. */
export function useThreadRecapView(sessionId: string | null): ThreadRecapView {
  return useSyncExternalStore(subscribeThreadRecaps, () =>
    getThreadRecap(sessionId ?? ""),
  );
}

/**
 * Keeps the focused thread's recap current: once the turn settles and the
 * thread goes quiet, a hidden turn writes a fresh recap from the material the
 * stored one has not covered yet.
 */
export function useThreadRecap(session: Session, enabled: boolean): void {
  const view = useSyncExternalStore(subscribeThreadRecaps, () =>
    getThreadRecap(session.id),
  );
  const viewRef = useRef(view);
  viewRef.current = view;

  const hasStreamingReply = session.blocks.some(
    (block) => block.role === "assistant" && block.streaming,
  );
  const settled =
    // A hidden recap turn bills real tokens, so it only runs while the
    // environment panel is actually showing this session's recap.
    enabled &&
    isRecapSurfaceVisible(session.id) &&
    !session.busy &&
    !hasStreamingReply &&
    !session.usageLimit &&
    view.status !== "pending";
  const source = settled
    ? deriveThreadRecapSource({
        sessionId: session.id,
        title: session.title,
        blocks: session.blocks,
        previousCoveredBlockId: view.coveredBlockId,
        hasPreviousRecap: !!view.text,
        pendingApproval: hasPendingApproval(session.blocks),
        pendingInput: session.pendingQuestion != null,
        planReady: latestPlanReady(session.blocks),
        latestFailed: latestReplyFailed(session.blocks),
      })
    : null;
  const sourceRef = useRef<ThreadRecapSource | null>(source);
  sourceRef.current = source;
  const signature = source?.signature ?? null;

  useEffect(() => {
    const current = sourceRef.current;
    if (!current || !signature || !settled) return;
    const canGenerate = shouldGenerateThreadRecap({
      enabled,
      settled,
      hasStreamingReply: false,
      hasNewMaterial: current.hasNewMaterial,
      signature,
      cachedSignature: viewRef.current.sourceSignature,
      failedSignature: failedRecapSignature(session.id),
      inFlightSignature: inFlightRecapSignature(session.id),
    });
    if (!canGenerate) return;

    const delay = resolveThreadRecapIdleMs({
      hasExistingRecap: !!viewRef.current.text,
    });
    const timer = setTimeout(() => {
      if (!beginThreadRecap(session.id, signature)) return;
      void requestThreadRecap({
        harness: session.harness,
        sessionId: session.id,
        cwd: session.cwd,
        model: session.model,
        modelSettings: session.modelSettings,
        providerAccountId: session.providerAccountId,
        previousRecap: viewRef.current.text ?? undefined,
        newMaterial: current.newMaterial,
        currentState: current.currentState,
      })
        .then((text) => {
          if (!text) {
            failThreadRecap(session.id, signature);
            return;
          }
          completeThreadRecap(session.id, {
            text: sanitizeThreadRecap(text, viewRef.current.text ?? undefined),
            coveredBlockId: current.latestBlockId,
            sourceSignature: signature,
            updatedAt: Date.now(),
          });
        })
        .catch(() => failThreadRecap(session.id, signature));
    }, delay);
    return () => clearTimeout(timer);
  }, [
    enabled,
    session.harness,
    session.id,
    session.model,
    session.providerAccountId,
    session.modelSettings,
    settled,
    signature,
  ]);
}

function latestPlanReady(blocks: readonly Block[]): boolean {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.plan) return block.plan.status === "ready";
  }
  return false;
}

function latestReplyFailed(blocks: readonly Block[]): boolean {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (
      block.role === "assistant" &&
      !block.streaming &&
      block.text.trim().length > 0
    ) {
      return isProviderFailureText(block.text);
    }
  }
  return false;
}
