import "../styles/teammates.css";

const LAYOUT_KEY = "vibegrid:crew-last-layout";

export type SavedCrewLayout = {
  readonly infoOpen?: boolean;
  readonly sideThreadId?: string;
  readonly splitTargetId?: string;
  readonly railWidth: number;
  readonly activeId?: string;
};

export function saveCrewLayoutSnapshot(layout: SavedCrewLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {}
}

export function loadCrewLayoutSnapshot(): SavedCrewLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return { railWidth: 260 };
    const parsed = JSON.parse(raw) as Partial<SavedCrewLayout>;
    return {
      ...(typeof parsed.sideThreadId === "string"
        ? { sideThreadId: parsed.sideThreadId }
        : {}),
      ...(typeof parsed.splitTargetId === "string"
        ? { splitTargetId: parsed.splitTargetId }
        : {}),
      railWidth: typeof parsed.railWidth === "number" ? parsed.railWidth : 260,
      ...(parsed.infoOpen === true ? { infoOpen: true } : {}),
      ...(parsed.activeId ? { activeId: parsed.activeId } : {}),
    };
  } catch {
    return { railWidth: 260 };
  }
}

export function CrewStartupShell() {
  const snapshot = loadCrewLayoutSnapshot();
  return (
    <div
      className="tm flex h-full w-full items-stretch gap-3 p-4 opacity-80"
      role="status"
      aria-label="Restoring Crew workspace"
      data-crew-startup-shell
    >
      <div
        className="flex shrink-0 flex-col gap-2.5 rounded-2xl border border-[var(--tm-border)] bg-content/[0.03] p-3"
        style={{
          width: `${Math.min(340, Math.max(200, snapshot.railWidth))}px`,
        }}
      >
        <div className="h-5 w-24 animate-pulse rounded-md bg-content/10" />
        <div className="grid grid-cols-3 gap-2">
          <div className="h-14 animate-pulse rounded-xl bg-content/8" />
          <div className="h-14 animate-pulse rounded-xl bg-content/8" />
          <div className="h-14 animate-pulse rounded-xl bg-content/8" />
        </div>
        <div className="mt-2 h-9 animate-pulse rounded-xl bg-content/7" />
        <div className="h-9 animate-pulse rounded-xl bg-content/7" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between rounded-2xl border border-[var(--tm-border)] bg-content/[0.025] p-4">
        <div className="h-7 w-44 animate-pulse rounded-full bg-content/8" />
        <div className="h-12 w-full animate-pulse rounded-2xl bg-content/8" />
      </div>
    </div>
  );
}
