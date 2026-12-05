import { TurnNotReadyError } from "../../../integrations/harness/core/types";
import type { HarnessDispatchResult } from "../../../integrations/harness/core/registry";
import { canSteerQueuedHead, queuedHead } from "./messageQueue";
import type { QueuedMessage, Session } from "./session";

/** Keep the pending message until the provider accepts it. Preparation is part of delivery. */
export async function deliverQueuedFollowUp<T>(options: {
  message: QueuedMessage;
  current: () => Session | undefined;
  isCurrentTurn: () => boolean;
  prepare: () => Promise<T>;
  steer: (prepared: T) => Promise<HarnessDispatchResult>;
  delivered: () => void;
  deferred: () => void;
  failed: (error: string) => void;
}): Promise<boolean> {
  const canDeliver = () => {
    const session = options.current();
    return (
      options.isCurrentTurn() &&
      !!session &&
      queuedHead(session) === options.message &&
      canSteerQueuedHead(session)
    );
  };
  if (!canDeliver()) return false;
  try {
    const prepared = await options.prepare();
    // An edit, cancellation, provider switch or stop during preparation must win.
    if (!canDeliver()) return false;
    const result = await options.steer(prepared);
    if (!result.dispatched || !canDeliver()) return false;
  } catch (error) {
    if (!options.isCurrentTurn()) return false;
    if (error instanceof TurnNotReadyError) options.deferred();
    else options.failed(error instanceof Error ? error.message : String(error));
    return false;
  }
  options.delivered();
  return true;
}
