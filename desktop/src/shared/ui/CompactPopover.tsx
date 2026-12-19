import type { ReactNode } from "react";
import { Popover, type PopoverProps } from "./Popover";
import { SurfaceBackdrop } from "../../app/shell/SurfaceBackdrop";

export const COMPACT_POPOVER_WIDTH = 272;

type Props = Omit<PopoverProps, "bare" | "className" | "width"> & {
  width?: number;
  className?: string;
  children: ReactNode;
};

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
