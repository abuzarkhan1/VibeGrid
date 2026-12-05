import type { Ref } from "react";

/** Opaque plane behind a floating surface, inside a positioned, isolated
 * frame. Clipped to the frame's radius and never interactive. */
export function SurfaceBackdrop({
  className = "popover-backdrop",
  ref,
}: {
  className?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-0 rounded-[inherit] ${className}`}
    />
  );
}
