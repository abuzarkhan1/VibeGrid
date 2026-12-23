export const COMPOSER_MAX_HEIGHT = 160;

type Resizable = {
  style: { height: string };
  scrollHeight: number;
  dataset?: { maxHeight?: string };
  parentElement?: {
    style: { minHeight: string };
    offsetHeight: number;
  } | null;
};

const measured = new WeakMap<HTMLTextAreaElement, string>();

function measurementKey(el: HTMLTextAreaElement): string {
  const style = getComputedStyle(el);
  return [
    el.value,
    el.clientWidth,
    style.font,
    style.lineHeight,
    style.letterSpacing,
    style.textIndent,
    style.padding,
    el.style.height,
    el.dataset?.maxHeight,
  ].join("\0");
}

export function restoreComposerSize(el: HTMLTextAreaElement) {
  if (measured.get(el) === measurementKey(el)) return;
  resizeComposer(el);
}

// EXTERNAL(Browser DOM): Hidden DOM elements with no layout box report `scrollHeight === 0`
// even when populated, so resizing must bail out to avoid collapsing mounted hidden tabs.
export function resizeComposer(
  el: Resizable,
  maxHeight = Number(el.dataset?.maxHeight) || COMPOSER_MAX_HEIGHT,
) {
  if (el.scrollHeight === 0) return;
  const wrapper = el.parentElement;
  const minHeight = wrapper?.style.minHeight ?? "";
  // EXTERNAL(Browser DOM): Temporarily setting `height: auto` to measure a textarea's
  // `scrollHeight` causes the browser to expand the sibling scroll viewport and clamp its
  // scroll position unless the wrapper's `minHeight` is locked during measurement.
  if (wrapper) wrapper.style.minHeight = `${wrapper.offsetHeight}px`;
  try {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  } finally {
    if (wrapper) wrapper.style.minHeight = minHeight;
  }
  if (
    typeof HTMLTextAreaElement !== "undefined" &&
    el instanceof HTMLTextAreaElement
  ) {
    measured.set(el, measurementKey(el));
  }
}
