import type { ComponentPropsWithRef } from "react";

type Props = Omit<ComponentPropsWithRef<"button">, "className"> & {
  danger?: boolean;
};

export function SecondaryButton({
  danger = false,
  type = "button",
  children,
  ...props
}: Props) {
  return (
    <button
      {...props}
      type={type}
      className={`secondary-button flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-ui font-medium ${
        danger
          ? "border-danger-fg/25 bg-danger-fg/10 text-danger-fg hover:border-danger-fg/40 hover:bg-danger-fg/15"
          : "border-border bg-transparent text-content hover:bg-content/[.06]"
      } disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent`}
    >
      {children}
    </button>
  );
}
