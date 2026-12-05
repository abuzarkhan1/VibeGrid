import type { ApprovalDecision } from "../../../integrations/harness";
import type { Attachment, Session } from "../../sessions/model/session";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import { displayAttachments } from "../../sessions/model/attachments";
import { listVibes, vibeLook, vibeState, type VibeStatus } from "./vibe";

export const FLOATING_VIBE_CHANGED = "vibe_chat_changed";
export const FLOATING_VIBE_REQUEST = "vibe_chat_request";
export type FloatingVibeEntry = {
  id: string;
  name: string;
  color: string;
  sessionId: string | null;
  status: VibeStatus;
};
export type FloatingVibeView = {
  monos: FloatingVibeEntry[];
  monoId: string | null;
  session: Session | null;
  error: string | null;
};
export type FloatingVibeAction =
  | { kind: "open" }
  | { kind: "submit"; text: string; attachments: Attachment[] }
  | { kind: "stop" }
  | { kind: "create" }
  | { kind: "approval"; requestId: number; decision: ApprovalDecision }
  | { kind: "question"; requestId: number; reply: UserQuestionReply }
  | { kind: "questionInteraction"; requestId: number }
  | { kind: "reveal" }
  | { kind: "openFile"; path: string }
  | { kind: "openArtifact"; id: string }
  | { kind: "resume" };
export type FloatingVibeRequest = {
  id: number;
  monoId: string;
  action: FloatingVibeAction;
};

export function floatingVibeRoster(
  enabled: boolean,
  sessions: readonly Session[] = [],
): FloatingVibeEntry[] {
  return enabled
    ? listVibes().map((mono) => {
        const session = sessions.find((s) => s.id === mono.sessionId);
        return {
          id: mono.id,
          ...vibeLook(mono),
          sessionId: mono.sessionId ?? null,
          status: session ? vibeState(session).status : "idle",
        };
      })
    : [];
}

/** Blob URLs belong to their webview; send attachment bytes/paths instead. */
export function floatingVibeSession(session: Session): Session {
  return {
    ...session,
    blocks: session.blocks.map((block) =>
      block.attachments?.length
        ? { ...block, attachments: floatingVibeAttachments(block.attachments) }
        : block,
    ),
    queuedMessages: session.queuedMessages?.map((message) => ({
      ...message,
      attachments: floatingVibeAttachments(message.attachments),
    })),
  };
}

export function floatingVibeAttachments(
  attachments: Attachment[],
): Attachment[] {
  return displayAttachments(attachments).map(
    ({ previewUrl: _preview, ...file }) => file,
  );
}

export type FloatingVibeHost = {
  open(monoId: string): Promise<Session | undefined>;
  submit(
    sessionId: string,
    text: string,
    attachments: Attachment[],
  ): boolean | void | Promise<boolean | void>;
  stop(sessionId: string): void;
  approval(
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
  ): void;
  question(
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ): void;
  questionInteraction(sessionId: string, requestId: number): void;
  reveal(monoId: string): Promise<void>;
  openFile(path: string): void | Promise<void>;
  openArtifact?(monoId: string, id: string): void | Promise<void>;
  resume(sessionId: string): void;
  /** Add a Mono and show it in place of the chat that asked. */
  create?(fromMonoId: string): Promise<void>;
};

/** Preparation may await disk; recheck the receipt before mutating a session. */
export async function deliverFloatingVibeRequest(
  request: FloatingVibeRequest,
  host: FloatingVibeHost,
  accept: () => Promise<boolean>,
): Promise<Session | undefined> {
  const session = await host.open(request.monoId);
  if (!session) throw new Error("That Vibe is no longer available.");
  if (!(await accept())) return undefined;
  const action = request.action;
  switch (action.kind) {
    case "open":
      break;
    case "submit": {
      const accepted = await host.submit(
        session.id,
        action.text,
        action.attachments,
      );
      if (accepted === false)
        throw new Error(
          "The message could not be sent. Try again in a moment.",
        );
      break;
    }
    case "stop":
      host.stop(session.id);
      break;
    case "approval":
      host.approval(session.id, action.requestId, action.decision);
      break;
    case "question":
      host.question(session.id, action.requestId, action.reply);
      break;
    case "questionInteraction":
      host.questionInteraction(session.id, action.requestId);
      break;
    case "reveal":
      await host.reveal(request.monoId);
      break;
    case "openFile":
      await host.openFile(action.path);
      break;
    case "openArtifact":
      if (!host.openArtifact) throw new Error("Artifacts are unavailable.");
      await host.openArtifact(request.monoId, action.id);
      break;
    case "resume":
      host.resume(session.id);
      break;
    case "create":
      if (!host.create) throw new Error("New Vibes are unavailable here.");
      await host.create(request.monoId);
      break;
    default:
      throw new Error("Unknown chat action.");
  }
  return session;
}
