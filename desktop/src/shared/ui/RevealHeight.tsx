import { useEffect, useState, type ReactNode } from "react";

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
  const [growIn, setGrowIn] = useState(animateIn);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setGrowIn(true);
  }
  const [rendered, setRendered] = useState(open);
  const closing = rendered && !open;

  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    if (document.documentElement.dataset.motion === "reduced" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      setRendered(false);
  }, [open]);

  if (!rendered && !open) return null;
  return (
    <div
      {...attributes}
      className={`${className} ${
        closing ? "reveal-height-out" : growIn ? "reveal-height-in" : ""
      }`}
      inert={closing || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing) setRendered(false);
      }}
    >
      {children}
    </div>
  );
}
