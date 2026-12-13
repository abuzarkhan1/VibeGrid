import type { ReactNode } from "react";
import {
  formatReleaseDate,
  presentReleaseNotes,
  releaseNotesTitle,
} from "../model/releaseNotes";
import { AgentMarkdown } from "../../features/sessions/ui/AgentMarkdown";
import { Modal } from "../../shared/ui/Modal";
import { ChevronRight } from "../../shared/ui/icons";
import "./releaseDialog.css";

type Props = {
  version: string;
  onClose: () => void;
};

export function ReleaseMarkdown({ markdown }: { markdown?: string }) {
  return (
    <AgentMarkdown
      className="whats-new-md"
      text={
        markdown ||
        "[See all VibeGrid release notes](https://thevibegrid.com/changelog)"
      }
      streaming={false}
    />
  );
}

export function WhatsNewBody({ version }: { version: string }) {
  return (
    <article aria-label={releaseNotesTitle(version)}>
      <ReleaseMarkdown markdown={presentReleaseNotes(version)?.markdown} />
    </article>
  );
}

export function ReleaseDialog({
  version,
  date,
  onClose,
  onOpenNotes,
  full = false,
  children,
}: Props & {
  date?: string | null;
  onOpenNotes?: () => void;
  full?: boolean;
  children: ReactNode;
}) {
  return (
    <Modal
      onClose={onClose}
      title={
        full ? `VibeGrid ${version} release notes` : releaseNotesTitle(version)
      }
      className="release-dialog"
      minimalHeader
      fitViewport
    >
      <div className="release-masthead">
        <h3>{full ? "Release notes" : "What’s new"}</h3>
        <p>
          VibeGrid {version}
          {date && (
            <>
              <span aria-hidden>·</span>
              <time dateTime={date}>{formatReleaseDate(date)}</time>
            </>
          )}
        </p>
      </div>
      <div
        className="release-content"
        role="region"
        aria-label={full ? "Release details" : "Release highlights"}
        tabIndex={0}
      >
        {children}
      </div>
      <footer className="release-actions">
        {onOpenNotes && (
          <button type="button" onClick={onOpenNotes}>
            Read full notes <ChevronRight aria-hidden className="size-3.5" />
          </button>
        )}
        <button type="button" onClick={onClose} className="release-done">
          {full ? "Done" : "Got it"}
        </button>
      </footer>
    </Modal>
  );
}

export function WhatsNewDialog({ version, onClose }: Props) {
  return (
    <ReleaseDialog
      version={version}
      date={presentReleaseNotes(version)?.date}
      onClose={onClose}
      full
    >
      <WhatsNewBody version={version} />
    </ReleaseDialog>
  );
}
