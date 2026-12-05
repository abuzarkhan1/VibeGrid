import { invoke } from "@tauri-apps/api/core";

export const COMPUTER_USE_ERROR_CODES = [
  "invalid_request",
  "approval_required",
  "unsupported_platform",
  "unsupported_action",
  "permission_denied",
  "unauthorized_caller",
  "grant_not_found",
  "wrong_caller",
  "wrong_session",
  "wrong_target",
  "self_target",
  "capability_denied",
  "expired",
  "budget_exhausted",
  "stale_generation",
  "killed",
  "queue_full",
  "state_unavailable",
  "target_not_found",
  "observation_timeout",
  "protected_window",
  "observation_too_large",
  "observation_failed",
  "element_not_found",
] as const;

export type ComputerUseErrorCode = (typeof COMPUTER_USE_ERROR_CODES)[number];
export type ComputerUseActionKind =
  | "observe"
  | "capture"
  | "inspect"
  | "click"
  | "double_click"
  | "move"
  | "drag"
  | "type"
  | "key_press"
  | "scroll"
  | "focus_window";
export type ComputerUseTarget = {
  windowId: number;
  pid: number;
  bundleId: string;
};
export type ComputerUseActionInput =
  | { kind: "none" }
  | { kind: "point"; x: number; y: number }
  | { kind: "drag"; fromX: number; fromY: number; toX: number; toY: number }
  | { kind: "text"; value: string }
  | { kind: "key"; value: string }
  | { kind: "scroll"; deltaX: number; deltaY: number }
  /** A control an inspection returned, so the app performs the action itself. */
  | { kind: "element"; id: number }
  | { kind: "element_text"; id: number; value: string };

/** How an action reaches the app: without moving focus, or by raising the window. */
export type ComputerUseDelivery = "background" | "foreground";

/** One addressable control an inspection returned. */
export type ComputerUseUiElement = {
  id: number;
  role: string;
  title: string;
  value: string;
  description: string;
  bounds: { x: number; y: number; width: number; height: number } | null;
  enabled: boolean;
};
export type ComputerUseGrantRequest = {
  caller: string;
  sessionId: string;
  target: ComputerUseTarget;
  actions: ComputerUseActionKind[];
  ttlMs: number;
  actionBudget: number;
};
export type ComputerUseActionRequest = {
  grantId: string;
  sessionId: string;
  kind: ComputerUseActionKind;
  target: ComputerUseTarget;
  input: ComputerUseActionInput;
  delivery?: ComputerUseDelivery;
};
export type ComputerUseGrant = {
  id: string;
  caller: string;
  sessionId: string;
  target: ComputerUseTarget;
  actions: ComputerUseActionKind[];
  createdAtMs: number;
  expiresAtMs: number;
  actionBudget: number;
  remainingActions: number;
  generation: number;
};
export type ComputerUseObservedWindow = {
  target: ComputerUseTarget;
  appName: string;
  bounds: { x: number; y: number; width: number; height: number } | null;
  frontmost: boolean;
};
export type ComputerUseObservation = {
  observedAtMs: number;
  untrusted: true;
  content:
    | { kind: "windows"; windows: ComputerUseObservedWindow[] }
    | {
        kind: "capture";
        target: ComputerUseTarget;
        width: number;
        height: number;
        pngBase64: string;
      }
    | { kind: "elements"; target: ComputerUseTarget; elements: ComputerUseUiElement[] }
    | {
        kind: "action";
        action: Exclude<ComputerUseActionKind, "observe" | "capture" | "inspect">;
        target: ComputerUseTarget;
      }
    | { kind: "model_output"; text: string };
};
export type ComputerUseAuthorizationStatus = {
  killed: boolean;
  generation: number;
  grants: ComputerUseGrant[];
  queuedActions: number;
  auditEvents: number;
};
export type ComputerUseStatus = {
  platform: "macos" | "windows" | "linux" | "unknown";
  supported: boolean;
  permissionGranted: boolean;
  accessibilityPermissionGranted: boolean;
  killShortcutRegistered: boolean;
  authorization: ComputerUseAuthorizationStatus;
};

const ERROR_MESSAGES: Record<ComputerUseErrorCode, string> = {
  invalid_request: "The Computer Use request is invalid.",
  approval_required: "A native VibeGrid safety approval is required.",
  unsupported_platform: "Computer Use is unsupported on this platform.",
  unsupported_action: "That Computer Use action is not supported.",
  permission_denied:
    "The operating system has not granted the required permission.",
  unauthorized_caller:
    "Computer Use is only available to a trusted workspace window.",
  grant_not_found: "No active Computer Use grant matches that id.",
  wrong_caller: "The Computer Use grant belongs to a different caller.",
  wrong_session: "The Computer Use grant belongs to a different session.",
  wrong_target: "The Computer Use target does not match the grant.",
  self_target: "VibeGrid-owned windows cannot be Computer Use targets.",
  capability_denied: "The grant does not allow that action.",
  expired: "The Computer Use grant has expired.",
  budget_exhausted: "The Computer Use action budget is exhausted.",
  stale_generation: "The Computer Use permit is stale.",
  killed: "The Computer Use kill switch is engaged.",
  queue_full: "Too many Computer Use actions are queued.",
  state_unavailable: "Computer Use state is unavailable.",
  target_not_found: "The target window is no longer available.",
  observation_timeout: "The observation did not finish in time.",
  protected_window: "The target window is protected from observation.",
  observation_too_large: "The observation is too large.",
  observation_failed: "The observation failed.",
  element_not_found:
    "No inspected element matches that id. Inspect the window again before acting.",
};

export function computerUseErrorMessage(code: ComputerUseErrorCode): string {
  return ERROR_MESSAGES[code];
}

export function computerUseStatus(): Promise<ComputerUseStatus> {
  return invoke<ComputerUseStatus>("computer_use_status");
}

export function computerUseRequestApproval(
  request: ComputerUseGrantRequest,
): Promise<string> {
  return invoke<string>("computer_use_request_approval", { request });
}

export function computerUseRequestRearm(): Promise<ComputerUseAuthorizationStatus> {
  return invoke<ComputerUseAuthorizationStatus>("computer_use_request_rearm");
}

export function computerUseGrant(
  request: ComputerUseGrantRequest,
  approvalId: string,
): Promise<ComputerUseGrant> {
  return invoke<ComputerUseGrant>("computer_use_grant", {
    request,
    approvalId,
  });
}

export function computerUseRevoke(grantId: string): Promise<void> {
  return invoke<void>("computer_use_revoke", { grantId });
}

export function computerUseKill(): Promise<ComputerUseAuthorizationStatus> {
  return invoke<ComputerUseAuthorizationStatus>("computer_use_kill");
}

export function computerUseObserve(
  request: ComputerUseActionRequest,
): Promise<ComputerUseObservation> {
  return invoke<ComputerUseObservation>("computer_use_observe", { request });
}

export function computerUseAction(
  request: ComputerUseActionRequest,
): Promise<ComputerUseObservation> {
  return invoke<ComputerUseObservation>("computer_use_action", { request });
}
