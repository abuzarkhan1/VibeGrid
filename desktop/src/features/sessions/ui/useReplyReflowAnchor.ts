import { useLayoutEffect, useRef, type RefObject } from "react";
import { layoutTransitionActive } from "../../../shared/lib/layoutTransition";
import { innerScrollerTakes } from "../../../shared/hooks/useLockOverscroll";

type Anchor = {
  message: HTMLElement;
  character: number;
  top: number;
};

export function useReplyReflowAnchor(
  scroller: HTMLDivElement | null,
  visible: boolean,
  following: RefObject<boolean>,
  remember: (element: HTMLElement) => void,
  adjustments: RefObject<number | undefined>,
) {
  const retained = useRef<Anchor | undefined>(undefined);
  useLayoutEffect(() => {
    if (!visible || !scroller) return;
    let width = scroller.clientWidth;
    let anchor = following.current ? undefined : retained.current;
    let frame = 0;
    let settleFrame = 0;
    let reflowUntil = 0;
    let adjustedTop: number | undefined = scroller.scrollTop;
    let measuredTop = scroller.scrollTop;
    let manualUntil = 0;
    let waitingForScroll = false;
    let draggingScroll = false;
    const capture = () => {
      if (following.current) {
        anchor = undefined;
        return;
      }
      if (!scroller.isConnected || scroller.clientWidth !== width) return;
      const viewport = scroller.getBoundingClientRect();
      for (const offsetY of [32, 48, 64]) {
        for (const fraction of [0.25, 0.5, 0.75]) {
          const range = document.caretRangeFromPoint?.(
            viewport.left + viewport.width * fraction,
            viewport.top + offsetY,
          );
          if (!range || range.startContainer.nodeType !== Node.TEXT_NODE)
            continue;
          const node = range.startContainer as Text;
          const message = node.parentElement?.closest<HTMLElement>(
            '[data-chat-message-role="assistant"]',
          );
          if (!message || !scroller.contains(message) || !node.length) continue;
          const offset = Math.min(range.startOffset, node.length - 1);
          // EXTERNAL(DOM / CSS): Whitespace characters can have a bounding rect before CSS line
          // wrapping and collapse to a zero rect afterward, causing Range-based scroll
          // anchoring to jump to the wrong position.
          if (/\s/.test(node.data[offset])) continue;
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const rect = range.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const prefix = document.createRange();
          prefix.selectNodeContents(message);
          prefix.setEnd(node, offset);
          anchor = {
            message,
            character: prefix.toString().length,
            top: rect.top - viewport.top,
          };
          measuredTop = scroller.scrollTop;
          return;
        }
      }
    };
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          capture();
        });
    };
    const onScroll = () => {
      const top = scroller.scrollTop;
      const programmatic = adjustments.current;
      adjustments.current = undefined;
      if (
        (adjustedTop != null && Math.abs(top - adjustedTop) < 1) ||
        (programmatic != null && Math.abs(top - programmatic) < 1)
      ) {
        adjustedTop = undefined;
        return;
      }
      adjustedTop = undefined;
      const now = performance.now();
      if (
        anchor &&
        (settleFrame || now < reflowUntil || layoutTransitionActive()) &&
        !draggingScroll &&
        !waitingForScroll &&
        now >= manualUntil
      )
        return;
      if (draggingScroll || waitingForScroll || now < manualUntil) {
        manualUntil = now + 180;
        waitingForScroll = false;
      }
      schedule();
    };
    const manualScroll = () => {
      manualUntil = performance.now() + 180;
      waitingForScroll = true;
      schedule();
    };
    const onWheel = (event: WheelEvent) => {
      if (!innerScrollerTakes(scroller, event)) manualScroll();
    };
    const pointerDown = () => {
      draggingScroll = true;
    };
    const pointerUp = () => {
      draggingScroll = false;
    };
    const keyDown = (event: KeyboardEvent) => {
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      )
        manualScroll();
    };
    const restoreCharacter = () => {
      if (!following.current && anchor?.message.isConnected) {
        let offset = anchor.character;
        const walker = document.createTreeWalker(
          anchor.message,
          NodeFilter.SHOW_TEXT,
        );
        let node: Text | null;
        while ((node = walker.nextNode() as Text | null)) {
          if (offset < node.length) break;
          offset -= node.length;
        }
        if (node && offset < node.length) {
          const range = document.createRange();
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const rect = range.getBoundingClientRect();
          if (!rect.width || !rect.height) anchor = undefined;
          else {
            const shift =
              rect.top - scroller.getBoundingClientRect().top - anchor.top;
            if (Math.abs(shift) > 0.5) {
              scroller.scrollTop += shift;
              adjustedTop = scroller.scrollTop;
              remember(scroller);
            }
          }
        }
      }
    };
    const resize = new ResizeObserver(() => {
      const next = scroller.clientWidth;
      if (!next || !scroller.isConnected) return;
      const reflow = next !== width;
      if (reflow && anchor) {
        reflowUntil = performance.now() + 180;
        manualUntil = 0;
        waitingForScroll = false;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      } else if (
        (draggingScroll ||
          waitingForScroll ||
          performance.now() < manualUntil) &&
        (adjustments.current == null ||
          Math.abs(scroller.scrollTop - adjustments.current) > 0.5) &&
        Math.abs(scroller.scrollTop - measuredTop) > 0.5
      ) {
        capture();
        width = next;
        return;
      }
      restoreCharacter();
      if (reflow && anchor && !following.current && !settleFrame) {
        // EXTERNAL(WebKit): WebKit can clamp an element's scrollTop after ResizeObserver
        // delivery, requiring a post-layout requestAnimationFrame recheck to restore the
        // anchored character.
        settleFrame = requestAnimationFrame(() => {
          settleFrame = 0;
          if (
            !scroller.isConnected ||
            scroller.clientWidth !== width ||
            draggingScroll ||
            waitingForScroll ||
            performance.now() < manualUntil
          )
            return;
          restoreCharacter();
          measuredTop = scroller.scrollTop;
        });
      }
      width = next;
      measuredTop = scroller.scrollTop;
      adjustedTop = scroller.scrollTop;
      if (!anchor) capture();
    });
    resize.observe(scroller);
    if (scroller.firstElementChild) resize.observe(scroller.firstElementChild);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: true });
    scroller.addEventListener("touchmove", manualScroll, { passive: true });
    scroller.addEventListener("pointerdown", pointerDown, { passive: true });
    scroller.addEventListener("keydown", keyDown);
    document.addEventListener("pointerup", pointerUp, { passive: true });
    if (!anchor) schedule();
    return () => {
      if (settleFrame) cancelAnimationFrame(settleFrame);
      retained.current = anchor;
      resize.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchmove", manualScroll);
      scroller.removeEventListener("pointerdown", pointerDown);
      scroller.removeEventListener("keydown", keyDown);
      document.removeEventListener("pointerup", pointerUp);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scroller, visible, following, remember, adjustments]);
}
