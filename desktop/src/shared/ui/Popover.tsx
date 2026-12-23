import { NativePopupHost } from "./NativePopupHost";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { SurfaceBackdrop } from "../../app/shell/SurfaceBackdrop";
import {
  focusableElements,
  moveFocusWithinScope,
  registerFocusScope,
} from "../hooks/useDialogFocusScope";
import { LAYER } from "../lib/layers";
import {
  animateExitSnapshot,
  MOTION_DURATION_FAST,
  MOTION_EASE_OUT,
} from "../lib/motion";
import {
  placePopover,
  type AnchorRect,
  type PopoverAlign,
  type PopoverPosition,
  type PopoverSide,
} from "../lib/popover";

export type PopoverAnchor =
  | HTMLElement
  | { current: HTMLElement | null }
  | DOMRect
  | { x: number; y: number }
  | null;

export type PopoverDismissReason = "outside" | "escape" | "tab";

type Props = Omit<ComponentPropsWithoutRef<"div">, "style"> & {
  anchor: PopoverAnchor;
  tabAnchor?: PopoverAnchor;
  side?: PopoverSide;
  align?: PopoverAlign;
  gap?: number;
  padding?: number;
  width?: number;
  minHeight?: number;
  maxHeight?: number;
  constrainHeight?: boolean;
  layer?: number;
  bare?: boolean;
  rounded?: string;
  style?: CSSProperties;
  autoFocus?: boolean;
  trapFocus?: boolean;
  onDismiss?: (reason: PopoverDismissReason) => void;
  dismissOnEscape?: boolean;
  ignore?: string;
  ref?: Ref<HTMLDivElement>;
};

export type PopoverProps = Props;

export const InDialog = createContext(false);

function dialogLayer(layer: number | undefined, inDialog: boolean): number {
  if (!inDialog) return layer ?? LAYER.popover;
  if (layer != null && layer >= LAYER.dialog) return layer;
  return (
    LAYER.dialogPopover + Math.max(0, (layer ?? LAYER.popover) - LAYER.popover)
  );
}

const FRAME = "isolate overflow-hidden border border-border shadow-float";
const FIRST_CONTROL =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const MENU_ITEM =
  '[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]';

type PopoverEscapeScope = {
  surface: HTMLElement;
  layer: number;
  dismiss: NonNullable<Props["onDismiss"]>;
};
const popoverEscapeScopes: PopoverEscapeScope[] = [];
let listeningForPopoverEscape = false;

function onPopoverEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  let topLayer = Number.NEGATIVE_INFINITY;
  const candidates: PopoverEscapeScope[] = [];
  for (const scope of popoverEscapeScopes) {
    if (!scope.surface.isConnected) continue;
    if (scope.layer > topLayer) {
      topLayer = scope.layer;
      candidates.length = 0;
    }
    if (scope.layer === topLayer) candidates.push(scope);
  }
  if (candidates.length === 0) return;
  const target = event.target instanceof Node ? event.target : null;
  const active = document.activeElement;
  const topmost =
    candidates.find(
      (scope) => target != null && scope.surface.contains(target),
    ) ??
    candidates.find(
      (scope) => active instanceof Node && scope.surface.contains(active),
    ) ??
    candidates[candidates.length - 1];
  event.preventDefault();
  event.stopPropagation();
  topmost.dismiss("escape");
}

function registerPopoverEscape(
  surface: HTMLElement | null,
  layer: number,
  dismiss: NonNullable<Props["onDismiss"]>,
) {
  if (!surface) return () => {};
  popoverEscapeScopes.push({ surface, layer, dismiss });
  if (!listeningForPopoverEscape) {
    window.addEventListener("keydown", onPopoverEscape, true);
    listeningForPopoverEscape = true;
  }
  return () => {
    const index = popoverEscapeScopes.findIndex(
      (scope) => scope.surface === surface,
    );
    if (index >= 0) popoverEscapeScopes.splice(index, 1);
    if (popoverEscapeScopes.length === 0 && listeningForPopoverEscape) {
      window.removeEventListener("keydown", onPopoverEscape, true);
      listeningForPopoverEscape = false;
    }
  };
}

function useAutoFocus(
  surface: RefObject<HTMLDivElement | null>,
  autoFocus: boolean,
  enabled: boolean,
  anchor: HTMLElement | null,
  tabAnchor: HTMLElement | null,
  inDialog: boolean,
  trapFocus: boolean,
  onDismiss: Props["onDismiss"],
  children: Props["children"],
  role: Props["role"],
) {
  const previous = useRef<HTMLElement | null>(null);
  const activeAtRender = useRef<HTMLElement | null>(
    typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  if (
    enabled &&
    typeof document !== "undefined" &&
    document.activeElement instanceof HTMLElement
  ) {
    activeAtRender.current = document.activeElement;
  }
  useEffect(() => {
    if (!enabled) return;
    const panel = surface.current;
    previous.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const target = panel?.hasAttribute("aria-activedescendant")
      ? panel
      : ((panel ? focusableElements(panel)[0] : null) ?? panel);
    const active = document.activeElement;
    const ownerMovedFocus =
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== activeAtRender.current;
    if (
      !(active instanceof HTMLElement && panel?.contains(active)) &&
      !ownerMovedFocus
    ) {
      target?.focus({ preventScroll: true });
    }
    return () => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active.isConnected &&
        !panel?.contains(active)
      )
        return;
      const anchored = anchor?.matches(FIRST_CONTROL)
        ? anchor
        : (anchor?.querySelector<HTMLElement>(FIRST_CONTROL) ?? anchor);
      const returnTarget = anchored?.isConnected ? anchored : previous.current;
      if (returnTarget?.isConnected) {
        returnTarget.focus({ preventScroll: true });
      }
    };
  }, [enabled, surface, anchor]);
  useEffect(() => {
    const panel = surface.current;
    if (!panel) return;
    const unregister = registerFocusScope(panel);
    const menu = role === "menu";
    if (!menu && !inDialog && !trapFocus) return unregister;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.target instanceof Node) || !panel.contains(event.target))
        return;
      if (menu && event.key === "Tab") {
        const tabReference = tabAnchor ?? anchor ?? previous.current;
        if (tabReference) {
          event.preventDefault();
          moveFocusFromAnchor(tabReference, event.shiftKey);
        }
        dismissRef.current?.("tab");
        return;
      }
      if (!menu) moveFocusWithinScope(panel, event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unregister();
    };
  }, [surface, inDialog, trapFocus, role, anchor, tabAnchor]);
  useEffect(() => {
    const panel = surface.current;
    if (!panel || role !== "menu" || (autoFocus && !enabled)) return;
    const originalTabIndices = new Map<HTMLElement, string | null>();
    const restore = (element: HTMLElement) => {
      const tabIndex = originalTabIndices.get(element);
      if (tabIndex == null) element.removeAttribute("tabindex");
      else element.setAttribute("tabindex", tabIndex);
      originalTabIndices.delete(element);
    };
    const reconcile = () => {
      const current = new Set(panel.querySelectorAll<HTMLElement>(MENU_ITEM));
      for (const element of [...originalTabIndices.keys()]) {
        if (!current.has(element)) restore(element);
      }
      for (const element of current) {
        if (!originalTabIndices.has(element)) {
          originalTabIndices.set(element, element.getAttribute("tabindex"));
        }
        element.tabIndex = -1;
      }
    };
    reconcile();
    const observer = new MutationObserver(reconcile);
    observer.observe(panel, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role"],
    });
    return () => {
      observer.disconnect();
      for (const element of [...originalTabIndices.keys()]) restore(element);
    };
  }, [surface, children, role, autoFocus, enabled]);
}

function origin(side: PopoverSide, align: PopoverAlign): string {
  const near = align === "start" ? "0%" : align === "end" ? "100%" : "50%";
  if (side === "bottom") return `${near} 0%`;
  if (side === "top") return `${near} 100%`;
  return side === "right" ? `0% ${near}` : `100% ${near}`;
}

function anchorElement(anchor: PopoverAnchor): HTMLElement | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) return anchor;
  return "current" in anchor ? anchor.current : null;
}

function moveFocusFromAnchor(anchor: HTMLElement, backwards: boolean): void {
  const trigger = anchor.matches(FIRST_CONTROL)
    ? anchor
    : (anchor.querySelector<HTMLElement>(FIRST_CONTROL) ?? anchor);
  const items = focusableElements(document.body);
  const target = backwards
    ? [...items]
        .reverse()
        .find(
          (item) =>
            item.compareDocumentPosition(trigger) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        )
    : items.find(
        (item) =>
          trigger.compareDocumentPosition(item) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      );
  (target ?? trigger).focus({ preventScroll: true });
}

function toRect(rect: DOMRect | AnchorRect): AnchorRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function anchorRect(anchor: PopoverAnchor): AnchorRect | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) {
    return toRect(anchor.getBoundingClientRect());
  }
  if ("current" in anchor) {
    const el = anchor.current;
    return el ? toRect(el.getBoundingClientRect()) : null;
  }
  if ("width" in anchor) return toRect(anchor);
  const { x, y } = anchor;
  return { left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
}

function anchorKey(anchor: PopoverAnchor): unknown {
  if (!anchor || anchor instanceof HTMLElement || "current" in anchor) {
    return anchor;
  }
  if ("width" in anchor) {
    return `${anchor.left}:${anchor.top}:${anchor.width}:${anchor.height}`;
  }
  return `${anchor.x}:${anchor.y}`;
}

function samePosition(a: PopoverPosition | null, b: PopoverPosition): boolean {
  return (
    a != null &&
    a.side === b.side &&
    a.left === b.left &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.width === b.width &&
    a.maxHeight === b.maxHeight
  );
}

export function Popover(props: Props) {
  const host = useContext(NativePopupHost);
  return host ? (
    <NativePopover {...props} host={host} />
  ) : (
    <WebPopover {...props} />
  );
}

function NativePopover({
  host,
  children,
  className,
  maxHeight,
  onDismiss,
  ignore,
  tabAnchor,
  ref,
  style,
  autoFocus = false,
  trapFocus = false,
  dismissOnEscape = true,
  ...props
}: Props & { host: HTMLElement }) {
  const surface = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef(props.anchor);
  anchorRef.current = props.anchor;
  const inDialog = useContext(InDialog);
  const layer = dialogLayer(props.layer, inDialog);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const dismissible = onDismiss !== undefined;
  useAutoFocus(
    surface,
    autoFocus,
    autoFocus,
    anchorElement(props.anchor),
    anchorElement(tabAnchor ?? null),
    inDialog,
    trapFocus,
    onDismiss,
    children,
    props.role,
  );
  useEffect(() => {
    if (!dismissible) return;
    const unregisterEscape = dismissOnEscape
      ? registerPopoverEscape(surface.current, layer, (reason) =>
          dismissRef.current?.(reason),
        )
      : undefined;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        surface.current?.contains(target) ||
        anchorElement(anchorRef.current)?.contains(target) ||
        (ignore && target.closest(ignore))
      )
        return;
      dismissRef.current?.("outside");
    };
    window.addEventListener("pointerdown", outside);
    return () => {
      unregisterEscape?.();
      window.removeEventListener("pointerdown", outside);
    };
  }, [dismissible, dismissOnEscape, ignore, layer]);
  const {
    anchor: _anchor,
    side: _side,
    align: _align,
    gap: _gap,
    padding: _padding,
    width: _width,
    minHeight: _minHeight,
    constrainHeight: _constrainHeight,
    layer: _layer,
    bare: _bare,
    rounded: _rounded,
    ...rest
  } = props;
  return createPortal(
    <div
      {...rest}
      data-dialog-popover=""
      ref={(el) => {
        surface.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      style={{ maxHeight: maxHeight ?? 400, ...style }}
      className={`relative w-full outline-none ${className ?? ""}`}
    >
      {children}
    </div>,
    host,
  );
}

function WebPopover({
  anchor,
  tabAnchor,
  side = "bottom",
  align = "start",
  gap,
  padding,
  width,
  minHeight,
  maxHeight,
  constrainHeight = true,
  layer: requestedLayer,
  bare = false,
  rounded = "rounded-xl",
  className,
  style,
  autoFocus = false,
  trapFocus = false,
  onDismiss,
  dismissOnEscape = true,
  ignore,
  ref,
  children,
  ...rest
}: Props) {
  const inDialog = useContext(InDialog);
  const layer = dialogLayer(requestedLayer, inDialog);
  const frame = useRef<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  useAutoFocus(
    surface,
    autoFocus,
    autoFocus && position !== null,
    anchorElement(anchor),
    anchorElement(tabAnchor ?? null),
    inDialog,
    trapFocus,
    onDismiss,
    children,
    rest.role,
  );
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const sideRef = useRef(side);
  sideRef.current = position?.side ?? side;
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const positionedRef = useRef(false);
  positionedRef.current = position !== null;
  const dismissible = onDismiss !== undefined;
  const key = anchorKey(anchor);

  useLayoutEffect(
    () => () => {
      if (!positionedRef.current) return;
      const activeSide = sideRef.current;
      const shiftX = activeSide === "right" ? -3 : activeSide === "left" ? 3 : 0;
      const shiftY = activeSide === "bottom" ? -3 : activeSide === "top" ? 3 : 0;
      animateExitSnapshot(frame.current, {
        shiftX,
        shiftY,
        scale: 0.975,
        duration: MOTION_DURATION_FAST,
        easing: MOTION_EASE_OUT,
        zIndex: layerRef.current,
      });
    },
    [],
  );

  const place = useCallback(() => {
    const el = frame.current;
    const rect = anchorRect(anchorRef.current);
    if (!el || !rect) return;
    const next = placePopover(
      rect,
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      { side, align, gap, padding, width, minHeight, maxHeight },
    );
    setPosition((prev) => (samePosition(prev, next) ? prev : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, side, align, gap, padding, width, minHeight, maxHeight]);

  useLayoutEffect(() => {
    place();
    const observer = new ResizeObserver(place);
    if (frame.current) observer.observe(frame.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [place]);

  useEffect(() => {
    if (!dismissible) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (frame.current?.contains(target)) return;
      if (anchorElement(anchorRef.current)?.contains(target)) return;
      const el =
        target instanceof Element ? target : (target.parentElement ?? null);
      if (ignore && el?.closest(ignore)) return;
      dismissRef.current?.("outside");
    };
    const unregisterEscape = dismissOnEscape
      ? registerPopoverEscape(surface.current, layer, (reason) =>
          dismissRef.current?.(reason),
        )
      : undefined;
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      unregisterEscape?.();
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [dismissible, dismissOnEscape, ignore, layer]);

  const placed: CSSProperties = position
    ? {
        position: "fixed",
        left: position.left,
        top: position.top,
        bottom: position.bottom,
        width: position.width,
        ...(constrainHeight ? { maxHeight: position.maxHeight } : {}),
      }
    : {
        position: "fixed",
        left: 0,
        top: 0,
        width,
        ...(constrainHeight
          ? { maxHeight: maxHeight ?? "calc(100vh - 16px)" }
          : {}),
        visibility: "hidden",
      };

  const frameInset = bare ? 0 : 2;
  const contentMaxHeight = constrainHeight
    ? position
      ? Math.max(0, position.maxHeight - frameInset)
      : maxHeight != null
        ? Math.max(0, maxHeight - frameInset)
        : `calc(100vh - ${16 + frameInset}px)`
    : undefined;

  return createPortal(
    <div
      ref={frame}
      data-popover-side={position?.side ?? side}
      data-dialog-popover={inDialog || undefined}
      style={{
        ...placed,
        zIndex: layer,
        transformOrigin: origin(position?.side ?? side, align),
      }}
      className={`${position ? "popover-open " : ""}${bare ? "" : `${FRAME} ${rounded}`}`}
    >
      {bare ? null : <SurfaceBackdrop />}
      <div
        {...rest}
        ref={(el) => {
          surface.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        data-popover-side={position?.side ?? side}
        style={{
          ...(contentMaxHeight != null ? { maxHeight: contentMaxHeight } : {}),
          ...style,
        }}
        className={`relative z-[1] outline-none ${className ?? ""}`}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
