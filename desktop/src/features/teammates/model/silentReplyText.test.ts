import { expect, it } from "vitest";
import { QUIET_MARKER } from "../../vibes/model/vibeHabits";
import { isQuietWatchReply } from "./busyMessageMode";
import { SILENT_SENTINEL, isSilentReplyText } from "./coordinatorCheckin.logic";

function fullCheck(text: string): boolean {
  const normalized = text.trim().replace(/[\s.!…]+$/u, "").toUpperCase();
  return (
    normalized.length === 0 ||
    isQuietWatchReply(text) ||
    normalized === SILENT_SENTINEL ||
    normalized === QUIET_MARKER
  );
}

it("matches the full check for padded markers and prose", () => {
  const cores = [
    "", SILENT_SENTINEL, "silent", QUIET_MARKER, "nothing_to_report",
    "[[no-update]]", "[NO_UPDATE]", "[SILENT]", "(empty)", "[no output]",
    `${QUIET_MARKER}S`, "silent treatment", "Done.", "x".repeat(5_000),
  ];
  const pads = ["", " ", "\n\n", "...", "!!!", "…", "\u200B", "\uFEFF", " . ! ".repeat(50)];
  for (const core of cores)
    for (const before of pads)
      for (const after of pads) {
        const text = before + core + after;
        expect(isSilentReplyText(text), JSON.stringify(text.slice(0, 80))).toBe(fullCheck(text));
      }
  expect(isSilentReplyText(`${QUIET_MARKER}${"!".repeat(100)}`)).toBe(true);
});
