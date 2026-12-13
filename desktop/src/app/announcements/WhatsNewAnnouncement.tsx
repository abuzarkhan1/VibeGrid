import { useState } from "react";
import { presentReleaseNotes } from "../model/releaseNotes";
import { ReleaseDialog, ReleaseMarkdown } from "../shell/WhatsNewDialog";
import {
  markAnnouncementSeen,
  shouldShowAnnouncement,
} from "./model/announcements";

type Props = {
  version: string | null;
  onOpenNotes?: (version: string) => void;
  changelog?: string;
};

// Short, hand-edited introductions are optional. Releases without one use
// the bundled Markdown, including links and any upgrade instructions.
const highlights: Partial<Record<string, readonly [string, string][]>> = {
  "0.17.6": [
    [
      "Appearance",
      "Adjust spacing, contrast and motion in Settings. Fine-tune the wallpaper and sidebar in Liquid Glass.",
    ],
    [
      "Sidebar",
      "Switch between Chat and Bot. Recent groups chats by date and keeps pinned sessions at the top.",
    ],
    [
      "New sessions",
      "Choose a project, then open Suggestions to explore code, review changes or plan a feature.",
    ],
    [
      "Composer",
      "Model controls fit smaller panes. You’ll get a warning if switching projects could drop attachments.",
    ],
    ["Saving settings", "If your preferences don’t save, retry in Settings."],
  ],
};

export function WhatsNewAnnouncement({
  version,
  onOpenNotes,
  changelog,
}: Props) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!version) return null;
  const notes = presentReleaseNotes(version, changelog);
  if (!notes?.markdown) return null;
  const id = `whats-new:${notes.version}`;
  if (dismissed === id || !shouldShowAnnouncement(id)) return null;

  const dismiss = () => {
    markAnnouncementSeen(id);
    setDismissed(id);
  };
  const items = changelog === undefined ? highlights[notes.version] : undefined;

  return (
    <ReleaseDialog
      version={notes.version}
      date={notes.date}
      onClose={dismiss}
      onOpenNotes={
        onOpenNotes &&
        (() => {
          dismiss();
          onOpenNotes(notes.version);
        })
      }
    >
      {items ? (
        <dl className="release-highlights">
          {items.map(([topic, detail]) => (
            <div key={topic}>
              <dt>{topic}</dt>
              <dd>{detail}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <ReleaseMarkdown markdown={notes.markdown} />
      )}
    </ReleaseDialog>
  );
}
