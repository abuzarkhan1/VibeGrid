const ANNOUNCEMENTS_STORAGE_KEY = "vibegrid:announcements:v1";

type Ledger = { seen: string[] };

function readLedger(): Ledger {
  try {
    const raw = localStorage.getItem(ANNOUNCEMENTS_STORAGE_KEY);
    if (raw == null) return { seen: [] };
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !Array.isArray((parsed as Ledger).seen)
    ) {
      return { seen: [] };
    }
    return {
      seen: (parsed as Ledger).seen.filter(
        (id): id is string => typeof id === "string",
      ),
    };
  } catch {
    return { seen: [] };
  }
}

export function readSeenAnnouncements(): string[] {
  return readLedger().seen;
}

export function shouldShowAnnouncement(
  id: string,
  seen: string[] = readSeenAnnouncements(),
): boolean {
  return !seen.includes(id);
}

export function markAnnouncementSeen(id: string) {
  const ledger = readLedger();
  if (ledger.seen.includes(id)) return;
  try {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({ seen: [...ledger.seen, id] }),
    );
  } catch {
    // private mode / quota
  }
}
