export function PageTab({
  id,
  controls,
  label,
  selected,
  onSelect,
}: {
  id: string;
  controls: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={controls}
      onClick={onSelect}
      className={`relative flex h-6.5 items-center justify-center rounded-sm px-3 text-[12px] font-medium leading-none focus-visible:outline-2 focus-visible:outline-ring ${
        selected
          ? "bg-content/[.045] text-content shadow-raised"
          : "text-content-muted hover:text-content"
      }`}
    >
      {label}
    </button>
  );
}
