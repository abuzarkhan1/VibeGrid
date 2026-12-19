type Props = {
  color?: string;
  className?: string;
};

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