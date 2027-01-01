import { useLockOverscroll } from "../../shared/hooks/useLockOverscroll";
import {
  formatReleaseDate,
  presentReleaseNotes,
  type ReleaseNotesTabSource,
} from "../model/releaseNotes";
import { ReleaseArticle, useReleaseSections } from "../shell/ReleaseNotesView";

export function ReleaseNotesSurface({
  source,
}: {
  source: ReleaseNotesTabSource;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const notes = presentReleaseNotes(source.version);
  const sections = useReleaseSections(source.version);

  return (
    <div
      ref={lockOverscroll}
      className="h-full overflow-y-auto overscroll-none"
    >
      <section aria-label="Release notes" className="release-page">
        <header>
          <h2>Release notes</h2>
          <p>
            VibeGrid {source.version}
            {notes?.date ? (
              <>
                <span aria-hidden>·</span>
                <time dateTime={notes.date}>
                  {formatReleaseDate(notes.date)}
                </time>
              </>
            ) : null}
          </p>
        </header>
        <ReleaseArticle version={source.version} sections={sections} />
      </section>
    </div>
  );
}
