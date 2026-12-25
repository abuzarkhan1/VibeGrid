import type { TeammateProfile } from "./types";

export const CREW_MENU_OPEN_EVENT = "crew_open";
export const CREW_MENU_NEW_EVENT = "crew_new";
export const CREW_MENU_STOP_ALL_EVENT = "crew_stop_all";

export type CrewMenuTarget = {
  readonly openLabel: string;
  readonly newLabel: string;
  readonly targetTeammateId: string | null;
};

export function computeCrewMenuTarget(
  profiles: readonly TeammateProfile[],
  activeTeammateId?: string | null,
  lastOpenTeammateId?: string | null,
): CrewMenuTarget {
  const byId = (id: string | null | undefined) =>
    id ? profiles.find((profile) => profile.id === id) : undefined;
  const target =
    byId(activeTeammateId) ??
    byId(lastOpenTeammateId) ??
    profiles.find((profile) => profile.kind === "main") ??
    profiles[0];
  return {
    openLabel: target ? `Open ${target.name}` : "Open Crew",
    newLabel: "New Teammate…",
    targetTeammateId: target?.id ?? null,
  };
}

export type CrewMenuToggleDecision =
  | { readonly action: "open"; readonly teammateId: string | null }
  | { readonly action: "close" };

export function decideCrewMenuToggle(input: {
  readonly teammatesOpen: boolean;
  readonly activeTeammateId: string | null;
  readonly targetTeammateId: string | null;
}): CrewMenuToggleDecision {
  if (
    input.teammatesOpen &&
    (input.targetTeammateId === null ||
      input.activeTeammateId === input.targetTeammateId)
  ) {
    return { action: "close" };
  }
  return { action: "open", teammateId: input.targetTeammateId };
}

export function isCrewToggleShortcut(event: {
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly code?: string;
  readonly key?: string;
}): boolean {
  return (
    event.altKey &&
    event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.code === "KeyB" || event.key?.toLowerCase() === "b")
  );
}
