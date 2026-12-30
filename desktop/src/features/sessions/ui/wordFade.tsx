import type { Element, ElementContent, Root } from "hast";
import { useEffect, useReducer, useRef, useState } from "react";
import { loadPacedReveal } from "../../settings/model/displayPrefs";
export { PACED_REVEAL_KEY } from "../../settings/model/displayPrefs";

export const WORD_FADE_MS = 320;

const CADENCE_FADE_MIN_MS = 120;
const CADENCE_FADE_MAX_MS = 400;
const CADENCE_SEED_MS = 160;
const CADENCE_GAP_CAP_MS = 1000;

const CADENCE_FADE_EASE = "cubic-bezier(0.33, 0.53, 0.67, 1)";

export function pacedRevealPreferred(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      !(document.documentElement.dataset.design === "signature" && document.documentElement.dataset.motion === "reduced") &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches &&
      loadPacedReveal()
    );
  } catch {
    return true;
  }
}

export function nextCadence(averageMs: number, gapMs: number): number {
  return averageMs * 0.7 + Math.min(gapMs, CADENCE_GAP_CAP_MS) * 0.3;
}

export function cadenceFadeMs(averageMs: number): number {
  return Math.min(
    CADENCE_FADE_MAX_MS,
    Math.max(CADENCE_FADE_MIN_MS, averageMs * 3),
  );
}

export function useCadenceFade(text: string): {
  durationMs: number;
  easing: string;
} {
  const state = useRef({
    text,
    average: CADENCE_SEED_MS,
    lastBurst: null as number | null,
  });
  const current = state.current;
  if (text !== current.text) {
    if (text.length > current.text.length) {
      const now = performance.now();
      if (current.lastBurst !== null)
        current.average = nextCadence(current.average, now - current.lastBurst);
      current.lastBurst = now;
    }
    current.text = text;
  }
  return {
    durationMs: Math.round(cadenceFadeMs(current.average)),
    easing: CADENCE_FADE_EASE,
  };
}
const REVEAL_MIN_CPS = 90;
const REVEAL_CATCHUP_S = 0.22;
const REVEAL_HOLD_MS = 150;
export const REVEAL_FRAME_MS = 30;

export function revealEnd(
  text: string,
  at: number,
  streaming: boolean,
): number {
  for (let i = Math.max(0, Math.ceil(at)); i < text.length; i++) {
    if (isSpace(text.charCodeAt(i))) return i;
  }
  if (!streaming) return text.length;
  let end = text.length;
  while (end > 0 && !isSpace(text.charCodeAt(end - 1))) end--;
  return end;
}

function isSpace(code: number): boolean {
  return code === 32 || code === 10 || code === 9 || code === 13;
}

export function useStreamedText(
  text: string,
  streaming: boolean,
  revealOnMount = streaming,
  active = true,
): { text: string; revealing: boolean } {
  const [mountReveal, setMountReveal] = useState(revealOnMount);
  const [heldText, setHeldText] = useState<string | null>(
    revealOnMount ? null : text,
  );
  const end =
    heldText === text ? text.length : revealEnd(text, text.length, streaming);
  const behind = end < text.length;

  useEffect(() => {
    if (mountReveal) setMountReveal(false);
  }, [mountReveal]);

  useEffect(() => {
    if (!behind || !active) return;
    const timer = window.setTimeout(() => setHeldText(text), REVEAL_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [active, behind, text]);

  return {
    text: behind && active ? text.slice(0, end) : text,
    revealing: active && (behind || mountReveal),
  };
}

export function usePacedText(
  text: string,
  streaming: boolean,
  revealOnMount = streaming,
  active = true,
): { text: string; revealing: boolean } {
  const shown = useRef(revealOnMount ? 0 : text.length);
  const pacing = useRef(streaming || revealOnMount);
  const latest = useRef({ text, streaming });
  latest.current = { text, streaming };
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const wasActive = useRef(active);

  if (streaming) pacing.current = true;
  if (
    !active ||
    !wasActive.current ||
    (typeof document !== "undefined" && document.hidden)
  )
    shown.current = text.length;
  wasActive.current = active;
  if (!pacing.current) shown.current = text.length;
  shown.current = Math.min(shown.current, text.length);
  const behind = shown.current < text.length;

  useEffect(() => {
    if (!active || !pacing.current) return;
    if (!behind) {
      if (!streaming) pacing.current = false;
      return;
    }
    let position = shown.current;
    let last = performance.now();
    let heldText = "";
    let heldAt = 0;
    let frame = 0;
    const finishHidden = () => {
      if (!document.hidden) return;
      cancelAnimationFrame(frame);
      shown.current = latest.current.text.length;
      rerender();
    };
    const tick = (now: number) => {
      const { text, streaming } = latest.current;
      if (document.hidden) {
        finishHidden();
        return;
      }
      const elapsed = now - last;
      if (elapsed < REVEAL_FRAME_MS) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const dt = elapsed / 1000;
      last = now;
      const backlog = text.length - position;
      const advance = Math.max(
        REVEAL_MIN_CPS * dt,
        backlog * (1 - Math.exp(-dt / REVEAL_CATCHUP_S)),
      );
      position = Math.min(text.length, position + advance);
      const end = revealEnd(text, position, streaming);
      if (end > shown.current) {
        shown.current = end;
        rerender();
      }
      if (position >= text.length && shown.current < text.length) {
        if (heldText !== text) {
          heldText = text;
          heldAt = now;
        }
        if (now - heldAt >= REVEAL_HOLD_MS) {
          shown.current = text.length;
          rerender();
        }
      }
      if (shown.current < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    document.addEventListener("visibilitychange", finishHidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", finishHidden);
    };
  }, [active, streaming, behind]);

  return {
    text: behind ? text.slice(0, shown.current) : text,
    revealing: behind,
  };
}

export function useWordFading(active: boolean, fadeMs = WORD_FADE_MS): boolean {
  const [lingering, setLingering] = useState(false);
  const lastFadeMs = useRef(fadeMs);
  lastFadeMs.current = fadeMs;

  useEffect(() => {
    if (active) {
      setLingering(true);
      return;
    }
    const timer = window.setTimeout(
      () => setLingering(false),
      lastFadeMs.current,
    );
    return () => window.clearTimeout(timer);
  }, [active]);

  return active || lingering;
}

// EXTERNAL(CSS): Showing a subtree previously hidden with display: none restarts its CSS
// animations, so already-visible words must be marked settled before hiding or tab-switching.
export function settleWordFades(root: ParentNode) {
  for (const word of root.querySelectorAll(
    ".word-fading [data-word-fade]:not([data-word-settled])",
  )) {
    word.setAttribute("data-word-settled", "");
  }
}

export function settleCatchUpFades(root: ParentNode & Node): () => void {
  settleWordFades(root);
  let frame = 0;
  const observer = new MutationObserver(() => {
    settleWordFades(root);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(stop);
  });
  const timer = window.setTimeout(stop, CATCH_UP_LIMIT_MS);
  function stop() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
  }
  observer.observe(root, { childList: true, subtree: true });
  return stop;
}

const CATCH_UP_LIMIT_MS = 500;

const UNFADED_TAGS = new Set(["a", "code", "pre", "svg", "math", "kbd"]);

export function rehypeWordFade() {
  return (tree: Root) => {
    const wrap = (value: string): ElementContent[] =>
      value
        .split(/(\s+)/)
        .filter(Boolean)
        .map((part) =>
          isSpace(part.charCodeAt(0))
            ? { type: "text", value: part }
            : {
                type: "element",
                tagName: "span",
                properties: { dataWordFade: "" },
                children: [{ type: "text", value: part }],
              },
        );

    const walk = (parent: Root | Element) => {
      // EXTERNAL(Streamdown): Streamdown memoizes prose elements by source position and
      // className while ignoring children changes, so ancestor classNames must change while
      // word-fade spans are active.
      if (parent.type === "element") {
        const classes = parent.properties.className;
        parent.properties.className = [
          ...(Array.isArray(classes)
            ? classes
            : classes
              ? [String(classes)]
              : []),
          "word-fade-content",
        ];
      }
      const children: Array<Root["children"][number]> = [];
      for (const child of parent.children) {
        if (child.type === "text") children.push(...wrap(child.value));
        else {
          if (child.type === "element" && !UNFADED_TAGS.has(child.tagName)) {
            walk(child);
          }
          children.push(child);
        }
      }
      parent.children = children as typeof parent.children;
    };

    walk(tree);
  };
}
