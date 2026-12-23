export const MOTION_DURATION_FAST = 130;
export const MOTION_DURATION_BASE = 180;
export const MOTION_DURATION_MODAL = 200;
export const MOTION_DURATION_MODAL_CLOSE = 160;
export const MOTION_DURATION_PANEL = 240;
export const MOTION_DURATION_PANEL_CLOSE = 200;
export const MOTION_DURATION_EXIT = 150;

export const MOTION_EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
export const MOTION_EASE_PANEL = "cubic-bezier(0.32, 0.72, 0, 1)";
export const MOTION_EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";
export const MOTION_EASE_IN_OUT = "cubic-bezier(0.25, 0.1, 0.25, 1)";

export function panelTiming(
  from: number,
  to: number,
  travel: number,
  opening: boolean,
): KeyframeAnimationOptions {
  const duration = opening
    ? MOTION_DURATION_PANEL
    : MOTION_DURATION_PANEL_CLOSE;
  const fraction = Math.min(1, Math.abs(to - from) / Math.max(1, travel));
  return {
    duration: Math.round(duration * Math.sqrt(fraction)),
    easing: MOTION_EASE_PANEL,
    fill: "both",
  };
}

export function prefersReducedMotion(): boolean {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.motion === "reduced"
  ) {
    return true;
  }
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    return true;
  }
  return false;
}

export function canAnimateElement(
  element: Element | null | undefined,
): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    typeof element.animate === "function" &&
    !prefersReducedMotion()
  );
}

export function hasMeasuredLayout(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  return (
    rect.width > 0 ||
    rect.height > 0 ||
    element.offsetWidth > 0 ||
    element.offsetHeight > 0
  );
}

export function canAnimateLayout(
  element: Element | null | undefined,
): element is HTMLElement {
  return canAnimateElement(element) && hasMeasuredLayout(element);
}

export function reorderMotion() {
  const style = window.getComputedStyle(document.documentElement);
  const duration = style.getPropertyValue("--motion-reorder-duration").trim();
  const milliseconds =
    parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000);
  return {
    duration:
      !prefersReducedMotion() && Number.isFinite(milliseconds)
        ? Math.max(0, milliseconds)
        : 0,
    easing:
      style.getPropertyValue("--motion-ease-out").trim() || MOTION_EASE_OUT,
  };
}

export function tabCloseDuration() {
  const value = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue("--motion-tab-close-duration")
    .trim();
  const duration = parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
  return (Number.isFinite(duration) && duration > 0 ? duration : 0) || 180;
}

const STRIP_ATTRS = [
  "id",
  "role",
  "tabindex",
  "data-popover-side",
  "data-dialog-popover",
  "data-explorer-menu",
  "data-rail-tooltip",
];

function prepareSnapshot(source: HTMLElement, clone: HTMLElement) {
  // EXTERNAL(DOM): Element.cloneNode does not preserve scrollTop/scrollLeft, so scroll offsets must be captured and restored after attachment.
  const scrolls: [Element, number, number][] = [];
  const originals = source.querySelectorAll("*");
  const prepare = (original: Element, copy: Element) => {
    for (const attr of STRIP_ATTRS) {
      if (attr !== "role" || copy === clone) copy.removeAttribute(attr);
    }
    if (original.scrollTop || original.scrollLeft) {
      scrolls.push([copy, original.scrollTop, original.scrollLeft]);
    }
  };
  prepare(source, clone);
  clone.querySelectorAll("*").forEach((copy, i) => prepare(originals[i], copy));
  return () => {
    for (const [target, top, left] of scrolls) {
      target.scrollTop = top;
      target.scrollLeft = left;
    }
  };
}

export function animateExitSnapshot(
  element: HTMLElement | null,
  options: {
    shiftX?: number;
    shiftY?: number;
    scale?: number;
    duration?: number;
    easing?: string;
    zIndex?: number;
  } = {},
) {
  if (!canAnimateElement(element) || !element.isConnected) return;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const opacity = Number.parseFloat(getComputedStyle(element).opacity);
  if (opacity === 0) return;
  const clone = element.cloneNode(true) as HTMLElement;
  const restoreScroll = prepareSnapshot(element, clone);
  clone.classList.remove(
    "popover-open",
    "modal-panel",
    "modal-backdrop",
    "dialog-scrim",
  );
  clone.setAttribute("aria-hidden", "true");
  clone.inert = true;
  clone.style.animation = "none";
  clone.style.position = "fixed";
  clone.style.left = `${rect.left}px`;
  clone.style.top = `${rect.top}px`;
  clone.style.right = "auto";
  clone.style.bottom = "auto";
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.margin = "0";
  clone.style.translate = "none";
  clone.style.rotate = "none";
  clone.style.scale = "none";
  clone.style.transform = "none";
  clone.style.pointerEvents = "none";
  clone.style.visibility = "visible";
  if (options.zIndex != null) clone.style.zIndex = String(options.zIndex - 1);

  const {
    shiftX = 0,
    shiftY = 0,
    scale = 0.975,
    duration = MOTION_DURATION_FAST,
    easing = MOTION_EASE_OUT,
  } = options;

  queueMicrotask(() => {
    if (element.isConnected || !document.body) return;
    document.body.append(clone);
    restoreScroll();
    const animation = clone.animate(
      [
        {
          opacity: Number.isFinite(opacity) ? opacity : 1,
          transform: "translate3d(0, 0, 0) scale(1)",
        },
        {
          opacity: 0,
          transform: `translate3d(${shiftX}px, ${shiftY}px, 0) scale(${scale})`,
        },
      ],
      { duration, easing, fill: "forwards" },
    );
    const remove = () => {
      clone.remove();
    };
    animation.onfinish = remove;
    animation.oncancel = remove;
  });
}
