import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  hasMeasuredLayout,
  MOTION_DURATION_PANEL_CLOSE,
  prefersReducedMotion,
} from "../lib/motion";

export function RevealHeight({
  open = true,
  animateIn = false,
  className = "",
  children,
  ...attributes
}: {
  open?: boolean;
  animateIn?: boolean;
  className?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const ref = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(open);
  const [expanded, setExpanded] = useState(
    open && (!animateIn || prefersReducedMotion()),
  );
  if (open && !rendered) setRendered(true);
  const closing = rendered && !open;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!rendered || !el) return;
    if (prefersReducedMotion() || !hasMeasuredLayout(el)) {
      if (open) setExpanded(true);
      else setRendered(false);
      return;
    }
    if (open) {
      if (expanded) return;
      const frame = requestAnimationFrame(() => setExpanded(true));
      return () => cancelAnimationFrame(frame);
    }
    setExpanded(false);
  }, [open, rendered, expanded]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(
      () => setRendered(false),
      MOTION_DURATION_PANEL_CLOSE + 60,
    );
    return () => window.clearTimeout(timer);
  }, [closing]);

  useEffect(() => {
    if (!open && !rendered) setExpanded(false);
  }, [open, rendered]);

  if (!rendered && !open) return null;
  const state = open && expanded ? "open" : "closed";
  return (
    <div
      {...attributes}
      ref={ref}
      data-reveal-state={state}
      className={`reveal-height ${className}`}
      inert={closing || undefined}
      onTransitionEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.propertyName === "grid-template-rows" &&
          !open
        ) {
          setRendered(false);
        }
      }}
    >
      {children}
    </div>
  );
}
