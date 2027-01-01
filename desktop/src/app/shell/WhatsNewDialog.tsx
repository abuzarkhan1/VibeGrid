import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  formatReleaseDate,
  presentReleaseNotes,
  releaseNotesTitle,
  type ReleaseHighlight,
} from "../model/releaseNotes";
import { Modal } from "../../shared/ui/Modal";
import { ChevronRight, ExternalLink } from "../../shared/ui/icons";
import {
  canAnimateLayout,
  MOTION_DURATION_PANEL,
  MOTION_EASE_PANEL,
} from "../../shared/lib/motion";
import {
  CHANGELOG_URL,
  hasTopics,
  ReleaseArticle,
  ReleaseReader,
  useReleaseSections,
} from "./ReleaseNotesView";

const SUMMARY_LIMIT = 6;

function useContinuousResize() {
  const anchor = useRef<HTMLDivElement>(null);
  const previous = useRef<{ width: number; height: number } | null>(null);
  const panelOf = () =>
    anchor.current?.closest<HTMLElement>(".release-dialog") ?? null;

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = null;
    const panel = panelOf();
    const frame = panel?.parentElement;
    if (!from || !frame || !canAnimateLayout(panel)) return;
    const timing = {
      duration: MOTION_DURATION_PANEL * 1.5,
      easing: MOTION_EASE_PANEL,
    };
    frame.animate(
      [{ width: `${from.width}px` }, { width: `${frame.offsetWidth}px` }],
      timing,
    );
    panel.animate(
      [{ height: `${from.height}px` }, { height: `${panel.offsetHeight}px` }],
      timing,
    );
  });

  const capture = () => {
    const panel = panelOf();
    if (panel)
      previous.current = {
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      };
  };
  return { anchor, capture };
}

export function ReleaseDialog({
  version,
  changelog,
  summary,
  onExpand,
  onClose,
}: {
  version: string;
  changelog?: string;
  summary?: readonly ReleaseHighlight[];
  onExpand?: () => void;
  onClose: () => void;
}) {
  const sections = useReleaseSections(version, changelog);
  const date = presentReleaseNotes(version, changelog)?.date;
  const content = useRef<HTMLDivElement>(null);
  const { anchor, capture } = useContinuousResize();
  const summarized = useRef(!!summary);
  const shown = summary?.slice(0, SUMMARY_LIMIT);
  const hidden = (summary?.length ?? 0) - (shown?.length ?? 0);

  useLayoutEffect(() => {
    if (summarized.current && !summary) content.current?.focus();
    summarized.current = !!summary;
  }, [summary]);

  return (
    <Modal
      onClose={onClose}
      title={
        summary
          ? releaseNotesTitle(version)
          : `VibeGrid ${version} release notes`
      }
      className={`release-dialog ${!summary && hasTopics(sections) ? "release-dialog-full" : ""}`}
      minimalHeader
      fitViewport
    >
      <div ref={anchor} className="release-masthead">
        <h3>{summary ? "What’s new" : "Release notes"}</h3>
        <p>
          VibeGrid {version}
          {date ? (
            <>
              <span aria-hidden>·</span>
              <time dateTime={date}>{formatReleaseDate(date)}</time>
            </>
          ) : null}
        </p>
      </div>
      {shown ? (
        <div
          ref={content}
          className="release-content"
          role="region"
          aria-label="Release highlights"
          tabIndex={0}
        >
          <dl className="release-highlights">
            {shown.map(({ title, detail }, index) => (
              <div key={title} style={{ "--row": index } as CSSProperties}>
                <dt>{title}</dt>
                <dd>{detail}</dd>
              </div>
            ))}
          </dl>
          {hidden > 0 ? (
            <p className="release-more">
              {hidden === 1 ? "1 more topic" : `${hidden} more topics`} in the
              full notes
            </p>
          ) : null}
        </div>
      ) : (
        <ReleaseReader
          version={version}
          sections={sections}
          contentRef={content}
        />
      )}
      <footer className="release-actions">
        {summary && onExpand ? (
          <button
            type="button"
            onClick={() => {
              capture();
              onExpand();
            }}
          >
            Read full notes
            <ChevronRight aria-hidden className="size-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void openUrl(CHANGELOG_URL).catch(() => undefined)}
          >
            All releases
            <ExternalLink
              aria-hidden
              className="size-3.5"
              strokeWidth={1.75}
            />
          </button>
        )}
        <button type="button" onClick={onClose} className="release-done">
          {summary ? "Got it" : "Done"}
        </button>
      </footer>
    </Modal>
  );
}

export function WhatsNewBody({ version }: { version: string }) {
  return (
    <ReleaseArticle version={version} sections={useReleaseSections(version)} />
  );
}

export function WhatsNewDialog({
  version,
  onClose,
}: {
  version: string;
  onClose: () => void;
}) {
  return <ReleaseDialog version={version} onClose={onClose} />;
}
