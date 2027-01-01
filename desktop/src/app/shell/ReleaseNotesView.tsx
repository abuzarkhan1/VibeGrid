import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { AgentMarkdown } from "../../features/sessions/ui/AgentMarkdown";
import { prefersReducedMotion } from "../../shared/lib/motion";
import {
  presentReleaseNotes,
  releaseNotesTitle,
  releaseSections,
  type ReleaseSection,
} from "../model/releaseNotes";
import "./releaseDialog.css";

export const CHANGELOG_URL = "https://thevibegrid.com/changelog";

const TOPIC_INSET = 20;

export function ReleaseMarkdown({ markdown }: { markdown?: string }) {
  return (
    <AgentMarkdown
      className="whats-new-md"
      text={
        markdown || `[See all VibeGrid release notes](${CHANGELOG_URL})`
      }
      streaming={false}
    />
  );
}

export function hasTopics(sections: readonly ReleaseSection[]) {
  return sections.filter((section) => section.title).length > 1;
}

export function useReleaseSections(version: string, changelog?: string) {
  return useMemo(
    () =>
      releaseSections(presentReleaseNotes(version, changelog)?.markdown ?? ""),
    [version, changelog],
  );
}

export function ReleaseArticle({
  version,
  sections,
}: {
  version: string;
  sections: readonly ReleaseSection[];
}) {
  return (
    <article aria-label={releaseNotesTitle(version)} className="release-article">
      {sections.length ? (
        sections.map((section, index) => (
          <section key={index} data-release-section={index}>
            {section.title ? <h4>{section.title}</h4> : null}
            <ReleaseMarkdown markdown={section.markdown} />
          </section>
        ))
      ) : (
        <>
          <p>The notes for this version aren’t included in this build.</p>
          <ReleaseMarkdown />
        </>
      )}
    </article>
  );
}

function sectionAt(content: HTMLElement) {
  const marks = content.querySelectorAll<HTMLElement>("[data-release-section]");
  if (content.scrollTop + content.clientHeight >= content.scrollHeight - 2)
    return content.scrollTop > 0 ? marks.length - 1 : 0;
  const top = content.getBoundingClientRect().top + 48;
  let current = 0;
  marks.forEach((mark, index) => {
    if (mark.getBoundingClientRect().top <= top) current = index;
  });
  return current;
}

export function ReleaseReader({
  version,
  sections,
  contentRef,
}: {
  version: string;
  sections: readonly ReleaseSection[];
  contentRef: RefObject<HTMLDivElement | null>;
}) {
  const nav = useRef<HTMLElement>(null);
  const chosen = useRef(false);
  const [active, setActive] = useState(0);
  const topics = hasTopics(sections);

  useLayoutEffect(() => {
    const list = nav.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !item) return;
    const place = () => {
      list.style.setProperty("--topic-x", `${item.offsetLeft}px`);
      list.style.setProperty("--topic-y", `${item.offsetTop}px`);
      list.style.setProperty("--topic-w", `${item.offsetWidth}px`);
      list.style.setProperty("--topic-h", `${item.offsetHeight}px`);
    };
    place();
    const left = item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2;
    const top = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    list.scrollTo?.({ left, top });
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(list);
    observer.observe(item);
    return () => observer.disconnect();
  }, [active, topics]);

  const release = () => {
    chosen.current = false;
  };

  return (
    <div className="release-reader">
      {topics ? (
        <nav ref={nav} aria-label="Topics" className="release-topics">
          {sections.map((section, index) => (
            <button
              key={index}
              type="button"
              aria-current={active === index}
              onClick={() => {
                const content = contentRef.current;
                const mark = content?.querySelector<HTMLElement>(
                  `[data-release-section="${index}"]`,
                );
                if (!content || !mark) return;
                chosen.current = true;
                setActive(index);
                content.scrollTo({
                  top:
                    index === 0
                      ? 0
                      : content.scrollTop +
                        mark.getBoundingClientRect().top -
                        content.getBoundingClientRect().top -
                        TOPIC_INSET,
                  behavior: prefersReducedMotion() ? "auto" : "smooth",
                });
              }}
            >
              {section.title ?? "Overview"}
            </button>
          ))}
        </nav>
      ) : null}
      <div
        ref={contentRef}
        className="release-content"
        role="region"
        aria-label="Release details"
        tabIndex={0}
        onWheel={release}
        onPointerDown={release}
        onKeyDown={release}
        onScroll={(event) => {
          if (!chosen.current) setActive(sectionAt(event.currentTarget));
        }}
      >
        <ReleaseArticle version={version} sections={sections} />
      </div>
    </div>
  );
}
