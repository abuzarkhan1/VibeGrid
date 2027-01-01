import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

const REQUEST_EVENT = "vibegrid-mobile-request";
const STATUS_EVENT = "vibegrid-mobile-status";

export type MobileCapability =
  | "view"
  | "chat"
  | "decide"
  | "edit"
  | "gitWrite"
  | "shell"
  | "preview"
  | "attach"
  | "manage"
  | "restore"
  | "delegate"
  | "export"
  | "usage";

export type MobileGrants = Record<string, MobileCapability[]>;

export type MobileDevice = {
  id: string;
  label: string;
  created: number;
  seen: number;
  grants: MobileGrants;
};

export type MobileStatus = {
  enabled: boolean;
  port: number;
  ports: number[];
  state: "disabled" | "checking" | "ready" | "repair";
  problem: { code: string; detail?: string } | null;
  origin: string | null;
  hostName: string;
  inviteOpen: boolean;
  pending: {
    id: string;
    label: string;
    words: string[];
    expiresAt: number;
  } | null;
  devices: MobileDevice[];
  leases: {
    id: string;
    device: string;
    project: string;
    expires: number;
    open: boolean;
  }[];
  previews: { id: string; project: string; origin: string }[];
  confirmations: {
    id: string;
    device: string;
    operation: string;
    title: string;
    expiresAt: number;
  }[];
  signals: Record<string, number>;
  audit: {
    at: number;
    device: string;
    project: string | null;
    operation: string;
    result: string;
  }[];
  keepAwakeUntil: number | null;
};

export type MobileInvite = {
  inviteId: string;
  code: string;
  payload: string;
  origin: string;
  expiresAt: number;
};

export type MobileRequest = {
  id: string;
  generation: number;
  method: string;
  params: Record<string, unknown>;
};

export const mobileStatus = () => invoke<MobileStatus>("mobile_status");
export const mobileEnable = (enabled: boolean, port: number) =>
  invoke<void>("mobile_enable", { enabled, port });
export const mobileRetry = () => invoke<void>("mobile_retry");
export const mobileAcceptOrigin = (origin: string) =>
  invoke<void>("mobile_accept_origin", { origin });
export const mobileInvite = () => invoke<MobileInvite>("mobile_invite");
export const mobileCancelInvite = () => invoke<void>("mobile_cancel_invite");
export const mobileAnswerPairing = (id: string, grants: MobileGrants | null) =>
  invoke<void>("mobile_answer_pairing", { id, grants });
export const mobileSetGrants = (device: string, grants: MobileGrants) =>
  invoke<void>("mobile_set_grants", { device, grants });
export const mobileRenameDevice = (device: string, label: string) =>
  invoke<void>("mobile_rename_device", { device, label });
export const mobileRevoke = (device: string) =>
  invoke<boolean>("mobile_revoke", { device });
export const mobileForgetAll = () => invoke<void>("mobile_forget_all");
export const mobileGrantShell = (device: string, project: string) =>
  invoke<unknown>("mobile_grant_shell", { device, project });
export const mobileCloseShell = (lease: string) =>
  invoke<boolean>("mobile_close_shell", { lease });
export const mobileApprovePreview = (pane: string, project: string) =>
  invoke<unknown>("mobile_approve_preview", { pane, project });
export const mobileRemovePreview = (id: string) =>
  invoke<void>("mobile_remove_preview", { id });
export const mobileConfirm = (id: string, allowed: boolean) =>
  invoke<boolean>("mobile_confirm", { id, allowed });
export const mobileKeepAwake = (minutes: number) =>
  invoke<void>("mobile_keep_awake", { minutes });

export type MobilePane = {
  id: string;
  origin: string;
  sessionId?: string | null;
};
export const mobilePreviewPanes = () =>
  invoke<MobilePane[]>("mobile_preview_panes");
export const mobileLoginItem = () => invoke<boolean>("mobile_login_item");
export const mobileSetLoginItem = (enabled: boolean) =>
  invoke<boolean>("mobile_set_login_item", { enabled });

export const mobileOwnerRegister = () => invoke<number>("mobile_owner_register");
export const mobileOwnerPublish = (generation: number, snapshot: unknown) =>
  invoke<boolean>("mobile_owner_publish", { generation, snapshot });
export const mobileOwnerReply = (
  id: string,
  generation: number,
  reply: unknown,
) => invoke<boolean>("mobile_owner_reply", { id, generation, reply });

function subscribe(start: () => Promise<UnlistenFn>): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  void start()
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export const onMobileRequest = (handler: (request: MobileRequest) => void) =>
  subscribe(() =>
    getCurrentWebviewWindow().listen<MobileRequest>(REQUEST_EVENT, (event) =>
      handler(event.payload),
    ),
  );

export const onMobileStatus = (handler: () => void) =>
  subscribe(() => listen(STATUS_EVENT, () => handler()));
