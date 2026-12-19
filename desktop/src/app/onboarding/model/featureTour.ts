export const FEATURE_TOUR_STORAGE_KEY = "vibegrid:feature-tour:v1";

export type TourAnchorId =
  | "rail"
  | "composer"
  | "changes"
  | "browser"
  | "inbox";

export type TourSpot = {
  id: TourAnchorId;
  title: string;
  body: string;
};

export const TOUR_SPOTS: readonly TourSpot[] = [
  {
    id: "rail",
    title: "Your workspaces",
    body: "Projects and chats live in the rail; every session keeps its own provider.",
  },
  {
    id: "composer",
    title: "Prompt composer",
    body: "Type a prompt, pick a provider, and send. Queued messages wait their turn.",
  },
  {
    id: "changes",
    title: "Review changes",
    body: "See every file the agent touched and ship the diff without leaving the app.",
  },
  {
    id: "browser",
    title: "Built-in browser",
    body: "Preview the running app beside the conversation and hand it to the agent.",
  },
  {
    id: "inbox",
    title: "PRs",
    body: "Every request that needs you lands here: approvals, answers and finished work.",
  },
];

type Ledger = { seen: string[] };

function readLedger(): Ledger {
  try {
    const raw = localStorage.getItem(FEATURE_TOUR_STORAGE_KEY);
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

export function loadTourSeen(): string[] {
  return readLedger().seen;
}

export function shouldShowTour(seen: string[] = loadTourSeen()): boolean {
  return TOUR_SPOTS.some((spot) => !seen.includes(spot.id));
}

export function markTourSeen(id: string) {
  const ledger = readLedger();
  if (ledger.seen.includes(id)) return;
  try {
    localStorage.setItem(
      FEATURE_TOUR_STORAGE_KEY,
      JSON.stringify({ seen: [...ledger.seen, id] }),
    );
  } catch {
  }
}

export function resetTourSeen() {
  try {
    localStorage.removeItem(FEATURE_TOUR_STORAGE_KEY);
  } catch {
  }
}
