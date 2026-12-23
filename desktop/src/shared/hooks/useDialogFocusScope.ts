import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { LAYER } from "../lib/layers";
import {
  animateExitSnapshot,
  MOTION_DURATION_MODAL_CLOSE,
  MOTION_EASE_PANEL,
} from "../lib/motion";

type Options = {
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: RefObject<HTMLElement | null>;
  autoFocus?: boolean;
  trap?: boolean;
  inert?: boolean;
};

const FOCUSABLE = [
  "summary",
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function focusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => {
      if (
        (element.tabIndex < 0 &&
          !(
            element.tagName === "SUMMARY" && !element.hasAttribute("tabindex")
          )) ||
        element.hidden ||
        element.getAttribute("aria-hidden") === "true" ||
        element.closest("[hidden],[inert]")
      )
        return false;
      const closedDetails = element.closest("details:not([open])");
      if (
        closedDetails &&
        !(
          element.tagName === "SUMMARY" &&
          element.parentElement === closedDetails
        )
      )
        return false;
      for (
        let current: HTMLElement | null = element;
        current && current !== panel.parentElement;
        current = current.parentElement
      ) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden")
          return false;
      }
      return true;
    },
  );
}

const focusScopes = new Set<HTMLElement>();
const inertLocks = new WeakMap<
  HTMLElement,
  { count: number; wasInert: boolean }
>();

function lockInert(element: HTMLElement): () => void {
  const existing = inertLocks.get(element);
  if (existing) existing.count += 1;
  else inertLocks.set(element, { count: 1, wasInert: element.inert });
  element.inert = true;
  return () => {
    const lock = inertLocks.get(element);
    if (!lock || --lock.count > 0) return;
    element.inert = lock.wasInert;
    inertLocks.delete(element);
  };
}

export function registerFocusScope(element: HTMLElement): () => void {
  focusScopes.add(element);
  return () => focusScopes.delete(element);
}

function nearestFocusScope(target: EventTarget | null): HTMLElement | null {
  let element =
    target instanceof HTMLElement
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;
  while (element) {
    if (focusScopes.has(element)) return element;
    element = element.parentElement;
  }
  return null;
}

export function moveFocusWithinScope(
  panel: HTMLElement,
  event: KeyboardEvent,
): void {
  if (event.key !== "Tab") return;
  const scope = nearestFocusScope(event.target);
  if (scope && scope !== panel) return;
  const items = focusableElements(panel);
  if (items.length === 0) {
    event.preventDefault();
    panel.focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const current = document.activeElement;
  const index = current instanceof HTMLElement ? items.indexOf(current) : -1;
  event.preventDefault();
  if (index === -1) {
    (event.shiftKey ? last : first).focus();
    return;
  }
  const nextIndex = event.shiftKey
    ? (index - 1 + items.length) % items.length
    : (index + 1) % items.length;
  items[nextIndex].focus();
}

export function useDialogFocusScope<T extends HTMLElement>(
  options: Options = {},
): RefObject<T | null> {
  const panelRef = useRef<T>(null);
  const capturedFocus = useRef<HTMLElement | null>(
    typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const unregisterFocusScope = registerFocusScope(panel);
    const previousFocus = optionsRef.current.returnFocus ?? {
      current: capturedFocus.current,
    };
    const releaseInert: (() => void)[] = [];

    if (optionsRef.current.inert) {
      let layer: HTMLElement = panel;
      while (layer.parentElement && layer.parentElement !== document.body) {
        layer = layer.parentElement;
      }
      for (const sibling of Array.from(document.body.children)) {
        if (
          sibling === layer ||
          !(sibling instanceof HTMLElement) ||
          [...focusScopes].some((scope) => sibling.contains(scope))
        )
          continue;
        releaseInert.push(lockInert(sibling));
      }
    }

    if (optionsRef.current.autoFocus !== false) {
      const requested = optionsRef.current.initialFocus?.current;
      const initial =
        requested && panel.contains(requested)
          ? requested
          : (focusableElements(panel)[0] ?? panel);
      const active = document.activeElement;
      const ownerMovedFocus =
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== capturedFocus.current;
      if (
        !(active instanceof HTMLElement && panel.contains(active)) &&
        !ownerMovedFocus
      ) {
        initial.focus({ preventScroll: true });
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!optionsRef.current.trap) return;
      moveFocusWithinScope(panel, event);
    };
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unregisterFocusScope();
      for (const release of releaseInert) release();
      if (panel.isConnected) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !panel.contains(active)
      )
        return;
      const target = previousFocus?.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(
    () => () => {
      const panel = panelRef.current;
      if (!panel || panel.classList.contains("modal-panel")) return;
      const scrim = panel.previousElementSibling;
      if (
        !(scrim instanceof HTMLElement) ||
        !scrim.classList.contains("dialog-scrim")
      ) {
        return;
      }
      const wrapper = panel.parentElement;
      const parsed = wrapper
        ? Number.parseInt(getComputedStyle(wrapper).zIndex, 10)
        : Number.NaN;
      const zIndex = Number.isFinite(parsed) ? parsed : LAYER.dialog;
      animateExitSnapshot(scrim, {
        scale: 1,
        duration: MOTION_DURATION_MODAL_CLOSE,
        easing: MOTION_EASE_PANEL,
        zIndex,
      });
      animateExitSnapshot(panel, {
        shiftY: 4,
        scale: 0.985,
        duration: MOTION_DURATION_MODAL_CLOSE,
        easing: MOTION_EASE_PANEL,
        zIndex,
      });
    },
    [],
  );

  return panelRef;
}
