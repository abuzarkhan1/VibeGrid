import { createContext } from "react";
import type { OrchestrationProposal } from "../model/orchestrationPlan";
import type { HarnessId } from "../../sessions/model/session";

export type OrchestrationWorkerDetail = {
  sessionId: string;
  leadId: string;
  title: string;
  harness: HarnessId;
};

export const OrchestrationWorkers = createContext<{
  selectedId: string | null;
  inspect(sessionId: string | null): void;
  openDetails?(worker: OrchestrationWorkerDetail): void;
}>({ selectedId: null, inspect: () => {} });

export const OrchestrationActions = createContext<{
  update(
    leadId: string,
    blockId: string,
    proposal: OrchestrationProposal,
  ): void;
  confirm(leadId: string, blockId: string): Promise<void>;
  retry(leadId: string, blockId: string): void;
  revise?(leadId: string, blockId: string, feedback: string): boolean;
  open(sessionId: string): void;
  openAgents?(workers: OrchestrationWorkerDetail[]): void;
} | null>(null);
