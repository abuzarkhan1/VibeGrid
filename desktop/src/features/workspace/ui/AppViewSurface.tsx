import type { ReactNode } from "react";

export function AppViewSurface({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        active
          ? "app-view-enter flex min-h-0 min-w-0 flex-1 flex-col"
          : "hidden"
      }
      aria-hidden={!active}
      inert={!active || undefined}
    >
      {children}
    </div>
  );
}
