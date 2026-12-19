import type { CSSProperties } from "react";

export function GradientBlurBackground({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden
      className={`gradient-blur-background ${className}`}
      style={style}
    >
      <span className="gradient-blur-background-soft" />
      <span className="gradient-blur-background-strong" />
    </div>
  );
}
