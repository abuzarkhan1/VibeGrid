import type { ReactNode } from "react";
import { Popover, type PopoverProps } from "./Popover";
import { SurfaceBackdrop } from "../../app/shell/SurfaceBackdrop";

/** Shared compact card width for composer-adjacent popovers. */
export const COMPACT_POPOVER_WIDTH = 272;

type Props = Omit<PopoverProps, "bare" | "className" | "width"> & {
  width?: number;
  className?: string;
  children: ReactNode;
};

/**
 * A compact popover card: 272px wide with a 16px radius, 8px inset and 32px
 * rows, sharing the context-window card's density and accent-aware selection.
 * The opaque backdrop stays a sibling so glass-theme blur still applies.
 */
export function CompactPopover({
  children,
  className,
  width = COMPACT_POPOVER_WIDTH,
  ...rest
}: Props) {
  return (
    <Popover {...rest} width={width} bare className="compact-popover">
      <SurfaceBackdrop className="popover-backdrop" />
      <div className={`compact-popover__content ${className ?? ""}`}>
        {children}
      </div>
    </Popover>
  );
}
