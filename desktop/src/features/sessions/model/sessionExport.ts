import {
  sessionDisplayTitle,
  type Block,
  type HarnessId,
  type Session,
} from "./session";

const ROLE_HEADING: Partial<Record<Block["role"], string>> = {
  user: "User",
  assistant: "Assistant",
  system: "System",
};

/**
 * A partial assistant response would be serialized as if it were complete, so
 * an in-flight conversation cannot be exported (same rule as VibeGrid's).
 */
export function sessionExportBlockedReason(
  session: Pick<Session, "busy" | "blocks">,
): string | null {
  if (session.busy) {
    return "This conversation is still running. Wait for the current turn to finish before exporting.";
  }
  if (session.blocks.some((block) => block.streaming)) {
    return "This conversation has a streaming message. Wait for the current response to finish before exporting.";
  }
  return null;
}

export function sessionExportMarkdown(
  session: Pick<Session, "title" | "harness" | "blocks">,
): string {
  const lines = [
    `# ${sessionDisplayTitle(session.title, session.harness)}`,
    "",
    "> Exported from VibeGrid.",
  ];
  for (const block of session.blocks) {
    if (block.internal || block.draft) continue;
    const heading = ROLE_HEADING[block.role];
    const text = block.text.trim();
    if (!heading || !text) continue;
    lines.push("", `## ${heading}`, "", text);
  }
  return `${lines.join("\n")}\n`;
}

const FILENAME_SAFE_REPLACE = /[^a-z0-9-]+/g;

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .trim()
    .replace(FILENAME_SAFE_REPLACE, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug.slice(0, 48) : "thread";
}

export function sessionExportFileName(input: {
  title: string;
  harness: HarnessId;
  now?: Date;
}): string {
  const dateBucket = (input.now ?? new Date())
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, "");
  return `vibegrid-thread-${slugifyTitle(sessionDisplayTitle(input.title, input.harness))}-${dateBucket}.md`;
}
