import { useState } from "react";
import {
  isFeatureRelease,
  releaseNotesForVersion,
  releaseNotesTitle,
} from "../model/releaseNotes";
import { AgentMarkdown } from "../../features/sessions/ui/AgentMarkdown";
import { Sparkles } from "../../shared/ui/icons";
import { AnnouncementSheet } from "./AnnouncementSheet";
import {
  markAnnouncementSeen,
  shouldShowAnnouncement,
} from "./model/announcements";

type Props = {
  version: string | null;
  onOpenNotes?: (version: string) => void;
  /** The changelog to read; the bundled one unless a test supplies its own. */
  changelog?: string;
};

/** Announces the release notes of the running version once per version. */
export function WhatsNewAnnouncement({
  version,
  onOpenNotes,
  changelog,
}: Props) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!version) return null;
  const notes = releaseNotesForVersion(version, changelog);
  if (!notes) return null;
  const id = `whats-new:${notes.source.version}`;
  if (dismissed === id || !shouldShowAnnouncement(id)) return null;

  const dismiss = () => {
    markAnnouncementSeen(id);
    setDismissed(id);
  };

  return (
    <AnnouncementSheet
      hero={<Sparkles className="size-7" strokeWidth={1.5} />}
      title={releaseNotesTitle(notes.source.version)}
      description="Highlights from this release."
      details={
        <AgentMarkdown
          className="whats-new-md"
          text={notes.markdown}
          streaming={false}
        />
      }
      presentation={
        isFeatureRelease(notes.source.version) ? "feature" : "sheet"
      }
      confirmLabel={onOpenNotes ? "Read full notes" : undefined}
      onConfirm={
        onOpenNotes
          ? () => {
              dismiss();
              onOpenNotes(notes.source.version);
            }
          : undefined
      }
      onDismiss={dismiss}
    />
  );
}
