import type { Ref } from "react";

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
