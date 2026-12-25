import type { Attachment, Session } from "../../sessions/model/session";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import type { SubmitOptions } from "../../../app/model/workspaceTypes";
import type { TeammateProfile, TeammateTask } from "./types";

export type TeammateTurnBridge = {
  submit: (
    sessionId: string,
    text: string,
    attachments?: Attachment[],
    options?: SubmitOptions,
  ) => unknown;
  stop: (sessionId: string) => void;
  approve: (sessionId: string, requestId: number, decision: "allow" | "deny") => void;
  answerQuestion: (sessionId: string, requestId: number, reply: UserQuestionReply) => void;
  ensureSession: (profile: TeammateProfile) => Promise<Session>;
  ensureWorkerSession: (task: TeammateTask, profile: TeammateProfile) => Promise<Session>;
};

let bridge: TeammateTurnBridge | null = null;
let hostProvider: (() => TeammateTurnBridge | null) | null = null;

export function registerTeammateTurnBridge(
  value: TeammateTurnBridge,
): () => void {
  bridge = value;
  return () => {
    if (bridge === value) bridge = null;
  };
}

export function setTeammateTurnBridgeProvider(
  provider: () => TeammateTurnBridge | null,
): void {
  hostProvider = provider;
}

export function getTeammateTurnBridge(): TeammateTurnBridge | null {
  return bridge ?? hostProvider?.() ?? null;
}
