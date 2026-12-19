import { useCallback, useRef } from "react";

type Edges = Pick<
  HTMLElement,
  | "scrollTop"
  | "scrollLeft"
  | "clientHeight"
  | "clientWidth"
  | "scrollHeight"
  | "scrollWidth"
>;
type Delta = Pick<WheelEvent, "deltaX" | "deltaY">;

export function atScrollEdge(el: Edges, e: Delta): boolean {
  const canScrollX = el.scrollWidth > el.clientWidth + 1;
  const canScrollY = el.scrollHeight > el.clientHeight + 1;
  const atTop = canScrollY && el.scrollTop <= 0 && e.deltaY < 0;
  const atBottom =
    canScrollY &&
    el.scrollTop + el.clientHeight >= el.scrollHeight - 1 &&
    e.deltaY > 0;
  const atLeft = canScrollX && el.scrollLeft <= 0 && e.deltaX < 0;
  const atRight =
    canScrollX &&
    el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 &&
    e.deltaX > 0;
  return atTop || atBottom || atLeft || atRight;
}

export function hasScrollRoom(el: Edges, e: Delta): boolean {
  if (e.deltaY < 0 && el.scrollTop > 0) return true;
  if (e.deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
    return true;
  }
  if (e.deltaX < 0 && el.scrollLeft > 0) return true;
  return e.deltaX > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}

function scrollable(node: HTMLElement, e: Delta): boolean {
  const style = getComputedStyle(node);
  return hasScrollRoom(node, {
    deltaX: /auto|scroll|overlay/.test(style.overflowX) ? e.deltaX : 0,
    deltaY: /auto|scroll|overlay/.test(style.overflowY) ? e.deltaY : 0,
  });
}

export function innerScrollerTakes(
  el: HTMLElement,
  e: Pick<WheelEvent, "target" | "deltaX" | "deltaY">,
): boolean {
  let node = e.target instanceof Element ? e.target : null;
  while (node && node !== el) {
    if (
      node instanceof HTMLElement &&
      hasScrollRoom(node, e) &&
      scrollable(node, e)
    )
      return true;
    node = node.parentElement;
  }
  return false;
}

export function lockOverscroll(
  el: HTMLElement,
  axis: "both" | "horizontal" = "both",
): () => void {
  const onWheel = (e: WheelEvent) => {
    if (axis === "horizontal") {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const horizontal = { deltaX: e.deltaX, deltaY: 0 };
      if (!atScrollEdge(el, horizontal)) return;
      if (innerScrollerTakes(el, { ...horizontal, target: e.target })) return;
      e.preventDefault();
      return;
    }
    if (!atScrollEdge(el, e)) return;
    if (hasScrollRoom(el, e) && scrollable(el, e)) return;
    if (innerScrollerTakes(el, e)) return;
    e.preventDefault();
  };
  el.addEventListener("wheel", onWheel, { passive: false });
  return () => el.removeEventListener("wheel", onWheel);
}

export function useLockOverscroll<T extends HTMLElement>() {
  const cleanup = useRef<(() => void) | null>(null);

  return useCallback((el: T | null) => {
    cleanup.current?.();
    cleanup.current = el ? lockOverscroll(el) : null;
  }, []);
}
