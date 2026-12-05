/**
 * Level-only view of the microphone while a capture runs. Heights are the
 * samples the host streamed; nothing is kept once the capture settles.
 */
export function LevelTrailStrip({
  active,
  levels,
}: {
  active: boolean;
  levels: number[];
}) {
  if (!active || !levels.length) return null;
  return (
    <div
      role="img"
      aria-label="Microphone levels"
      className="flex h-5 shrink-0 items-end gap-px border-t border-stroke px-3 pb-1"
    >
      {levels.map((level, index) => (
        <span
          key={index}
          data-level={level}
          style={{ height: `${level}%` }}
          className="min-w-0 flex-1 rounded-sm bg-accent/60"
        />
      ))}
    </div>
  );
}
