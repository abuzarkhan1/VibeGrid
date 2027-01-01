import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentMarkdown } from "./AgentMarkdown";

const PEEK_CLOSE_MS = 260;
const PEEK_GLIDE_MS = 320;

export function ThinkingPeek({
  text,
  live,
  cwd,
  onOpenFile,
}: {
  text: string;
  live: boolean;
  cwd?: string;
  onOpenFile?: (path: string) => void;
}) {
  const [mounted, setMounted] = useState(live);
  const view = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const shown = mounted || live;

  useEffect(() => {
    if (live) {
      setMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setMounted(false), PEEK_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [live]);

  useLayoutEffect(() => {
    const frame = view.current;
    const content = body.current;
    if (!frame || !content || typeof ResizeObserver === "undefined") return;
    let offset = 0;
    let glide: Animation | undefined;
    const follow = () => {
      const next = Math.max(0, content.offsetHeight - frame.clientHeight);
      frame.dataset.clipped = String(next > 1);
      if (next === offset) return;
      const current = new DOMMatrixReadOnly(getComputedStyle(content).transform).m42;
      offset = next;
      content.style.transform = `translateY(${-next}px)`;
      glide?.cancel();
      if (
        typeof content.animate !== "function" ||
        document.documentElement.dataset.motion === "reduced" ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;
      glide = content.animate(
        [
          { transform: `translateY(${current}px)` },
          { transform: `translateY(${-next}px)` },
        ],
        { duration: PEEK_GLIDE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    follow();
    return () => {
      observer.disconnect();
      glide?.cancel();
    };
  }, [shown]);

  if (!shown) return null;
  return (
    <div
      className="reveal-height thinking-peek"
      data-reveal-state={live ? "open" : "closed"}
      data-thinking-peek
      inert={!live}
    >
      <div>
        <div ref={view} className="thinking-peek-view">
          <div ref={body}>
            <AgentMarkdown
              className="agent-reasoning"
              text={text}
              streaming={live}
              cwd={cwd}
              onOpenFile={onOpenFile}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
