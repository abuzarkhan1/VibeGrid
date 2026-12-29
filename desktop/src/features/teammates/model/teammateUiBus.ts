export const TEAMMATE_OPEN_EVENT = "vibegrid:teammates-open";
export const TEAMMATE_CLOSE_EVENT = "vibegrid:teammates-close";
export const TEAMMATE_NEW_DIALOG_EVENT = "vibegrid:teammates-new-dialog";
export const TEAMMATE_EDIT_DIALOG_EVENT = "vibegrid:teammates-edit-dialog";
export const TEAMMATE_STOP_ALL_EVENT = "vibegrid:teammates-stop-all";
export const TEAMMATE_STOP_ALL_CONFIRM_EVENT = "vibegrid:teammates-stop-all-confirm";
export const TEAMMATE_REMOTE_SESSION_EVENT = "vibegrid:teammates-remote-session";
export const TEAMMATE_SWEEP_NOW_EVENT = "vibegrid:teammates-sweep-now";

export type TeammateRemoteSessionDetail = {
  environmentId: string;
  remoteSessionId: string;
  project: {
    id: string;
    cwd: string;
    name: string;
    folders?: string[];
  };
};

export function openRemoteTeammateSessionUi(detail: TeammateRemoteSessionDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TeammateRemoteSessionDetail>(TEAMMATE_REMOTE_SESSION_EVENT, { detail }),
  );
}

const OPEN_KEY = "vibegrid:open-teammate";
const VIEW_OPEN_KEY = "vibegrid:teammates-view-open";
export const TEAMMATE_INTRO_SEEN_KEY = "vibegrid:teammates-intro-seen";

export type TeammateOpenDetail = {
  teammateId: string;
  taskId?: string | null;
};

export function openTeammateUi(teammateId: string, taskId?: string | null): void {
  if (typeof window === "undefined") return;
  const detail: TeammateOpenDetail = { teammateId, taskId: taskId ?? null };
  window.dispatchEvent(new CustomEvent<TeammateOpenDetail>(TEAMMATE_OPEN_EVENT, { detail }));
}

export function closeTeammateUi(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TEAMMATE_CLOSE_EVENT));
}

export function openNewTeammateDialog(presetName?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ presetName?: string }>(TEAMMATE_NEW_DIALOG_EVENT, {
      detail: presetName ? { presetName } : {},
    }),
  );
}

export type TeammateSettingTarget = {
  readonly teammateId: string;
  readonly tab: "profile" | "guardrails" | "watches";
  readonly rowId?:
    | `watch-${string}`
    | "mcp-access"
    | "budget-cap"
    | "can-write-files"
    | "can-run-shell"
    | "can-use-browser"
    | "enforce-path-scope"
    | "watches"
    | "busy-mode" | "voice-pref" | "browser-profile" | "notifications";
};

export function openEditTeammateDialog(
  teammateId: string,
  target?: Omit<TeammateSettingTarget, "teammateId">,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{
      teammateId: string;
      initialTab?: "profile" | "guardrails" | "watches";
      highlightRowId?: string;
    }>(TEAMMATE_EDIT_DIALOG_EVENT, {
      detail: {
        teammateId,
        ...(target?.tab ? { initialTab: target.tab } : {}),
        ...(target?.rowId ? { highlightRowId: target.rowId } : {}),
      },
    }),
  );
}

export function requestStopAllTeammatesConfirm(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TEAMMATE_STOP_ALL_CONFIRM_EVENT));
}

export function saveOpenTeammateId(id?: string): void {
  if (typeof window === "undefined") return;
  try {
    if (id) localStorage.setItem(OPEN_KEY, id);
    else localStorage.removeItem(OPEN_KEY);
  } catch {
  }
}

export function loadOpenTeammateId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return localStorage.getItem(OPEN_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

import { parseCrewDeepLink } from "./teammatesLifecycle";

export const TEAMMATE_SPLIT_EVENT = "vibegrid:teammate-split";

export function openTeammateSplitPane(teammateId: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ teammateId: string | null }>(TEAMMATE_SPLIT_EVENT, {
      detail: { teammateId },
    }),
  );
}

export function openCrewDeepLink(
  rawUrl: string,
): { readonly teammateId: string; readonly messageId?: string } | null {
  const parsed = parseCrewDeepLink(rawUrl);
  if (!parsed) return null;
  openTeammateUi(parsed.teammateId);
  return parsed;
}

export function saveCrewViewOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(VIEW_OPEN_KEY, open ? "1" : "0");
  } catch {
  }
}

export function loadCrewViewOpen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(VIEW_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function loadTeammateIntroSeen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(TEAMMATE_INTRO_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function saveTeammateIntroSeen(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(TEAMMATE_INTRO_SEEN_KEY, "1");
  } catch {
  }
}
