export type ThemeSweepOrigin =
  | Element
  | { readonly x: number; readonly y: number }
  | null
  | undefined;

export type ThemeSweepOptions = {
  readonly origin?: ThemeSweepOrigin;
  readonly durationMs?: number;
  readonly animate?: boolean;
};

export type ThemeSweepCircle = {
  readonly x: number;
  readonly y: number;
  readonly endRadius: number;
  readonly startClipPath: string;
  readonly endClipPath: string;
};

type ViewTransitionLike = {
  readonly ready?: Promise<unknown>;
  readonly finished?: Promise<unknown>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (cb: () => void) => ViewTransitionLike;
};

const DEFAULT_SWEEP_DURATION_MS = 380;

function isReducedMotionPreferred(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

export function computeSweepCircle(
  origin: ThemeSweepOrigin,
  viewport: { readonly width: number; readonly height: number },
): ThemeSweepCircle {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  let x = width / 2;
  let y = height / 2;

  if (origin && typeof (origin as Element).getBoundingClientRect === "function") {
    const rect = (origin as Element).getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  } else if (
    origin &&
    typeof (origin as { x?: unknown }).x === "number" &&
    typeof (origin as { y?: unknown }).y === "number" &&
    Number.isFinite((origin as { x: number }).x) &&
    Number.isFinite((origin as { y: number }).y)
  ) {
    x = (origin as { x: number }).x;
    y = (origin as { y: number }).y;
  }

  const endRadius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  const rx = Math.round(x * 100) / 100;
  const ry = Math.round(y * 100) / 100;
  const rEnd = Math.round(endRadius * 100) / 100;

  return {
    x: rx,
    y: ry,
    endRadius: rEnd,
    startClipPath: `circle(0px at ${rx}px ${ry}px)`,
    endClipPath: `circle(${rEnd}px at ${rx}px ${ry}px)`,
  };
}

export function runThemeSweep(applyTheme: () => void, options: ThemeSweepOptions = {}): void {
  if (options.animate === false || typeof document === "undefined") {
    applyTheme();
    return;
  }
  const doc = document as DocumentWithViewTransition;
  if (isReducedMotionPreferred() || typeof doc.startViewTransition !== "function") {
    applyTheme();
    return;
  }

  const viewport = {
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  };
  const circle = computeSweepCircle(options.origin, viewport);
  const duration = options.durationMs ?? DEFAULT_SWEEP_DURATION_MS;
  const transition = doc.startViewTransition(() => {
    applyTheme();
  });

  if (transition?.ready && typeof transition.ready.then === "function") {
    void transition.ready
      .then(() => {
        if (typeof document.documentElement.animate === "function") {
          document.documentElement.animate(
            {
              clipPath: [circle.startClipPath, circle.endClipPath],
            },
            {
              duration,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-new(root)",
            },
          );
        }
      })
      .catch(() => {});
  }
}
