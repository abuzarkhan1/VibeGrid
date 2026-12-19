import {
  sessionConversationPage,
  type SessionReadOptions,
} from "../../agent-app/model/sessionConversation";
import { getMonoTranscriptPage } from "../../sessions/data/sessionStore";
import type { Session } from "../../sessions/model/session";

export async function readVibeConversation(
  session: Session,
  options: SessionReadOptions,
) {
  sessionConversationPage(
    { ...session, blocks: [] },
    { ...options, before: undefined },
  );
  let blocks = session.blocks;
  let before = session.monoTranscript?.before ?? null;
  let readOptions = options;
  if (options.before && !blocks.some((block) => block.id === options.before)) {
    const page = await getMonoTranscriptPage(session.id, {
      beforeBlockId: options.before,
    });
    blocks = page.blocks;
    before = page.before;
    readOptions = { ...options, before: undefined };
  }
  let result = sessionConversationPage({ ...session, blocks }, readOptions);
  while (result.turns.length < (options.limit ?? 3) && before != null) {
    const page = await getMonoTranscriptPage(session.id, { before });
    blocks = [...page.blocks, ...blocks];
    before = page.before;
    result = sessionConversationPage({ ...session, blocks }, readOptions);
  }
  if (!result.nextBefore && before != null && result.turns.length)
    result.nextBefore = result.turns[0].turnId;
  return result;
}
