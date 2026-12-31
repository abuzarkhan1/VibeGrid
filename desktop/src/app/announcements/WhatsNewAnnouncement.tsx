import { useMemo, useState } from "react";
import {
  presentReleaseNotes,
  releaseHighlights,
  releaseSections,
  type ReleaseHighlight,
} from "../model/releaseNotes";
import { ReleaseDialog } from "../shell/WhatsNewDialog";
import {
  markAnnouncementSeen,
  shouldShowAnnouncement,
} from "./model/announcements";

type Props = {
  version: string | null;
  changelog?: string;
};

const MINIMUM_TOPICS = 3;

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

function announcementSummary(
  version: string,
  markdown: string,
  changelog?: string,
): ReleaseHighlight[] | undefined {
  const written = changelog === undefined ? highlights[version] : undefined;
  if (written) return written.map(([title, detail]) => ({ title, detail }));
  const derived = releaseHighlights(releaseSections(markdown));
  return derived.length >= MINIMUM_TOPICS ? derived : undefined;
}

export function WhatsNewAnnouncement({ version, changelog }: Props) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const notes = useMemo(
    () => (version ? presentReleaseNotes(version, changelog) : null),
    [version, changelog],
  );
  const summary = useMemo(
    () =>
      notes
        ? announcementSummary(notes.version, notes.markdown, changelog)
        : undefined,
    [notes, changelog],
  );
  if (!notes?.markdown) return null;
  const id = `whats-new:${notes.version}`;
  const reading = expanded === id;
  if (dismissed === id || (!reading && !shouldShowAnnouncement(id)))
    return null;

  return (
    <ReleaseDialog
      version={notes.version}
      changelog={changelog}
      summary={reading ? undefined : summary}
      onExpand={() => {
        markAnnouncementSeen(id);
        setExpanded(id);
      }}
      onClose={() => {
        markAnnouncementSeen(id);
        setDismissed(id);
      }}
    />
  );
}
