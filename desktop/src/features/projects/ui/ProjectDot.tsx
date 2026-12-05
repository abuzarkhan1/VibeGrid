type Props = {
  /** Project color; omit to inherit the surrounding text color. */
  color?: string;
  className?: string;
};

/** The colored dot that stands for a project wherever its icon would be. */
export function ProjectDot({ color, className = "size-3" }: Props) {
  return (
    <span
      aria-hidden
      data-project-dot
      className={`${className} inline-block shrink-0 rounded-full ${
        color ? "" : "bg-current"
      }`}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}