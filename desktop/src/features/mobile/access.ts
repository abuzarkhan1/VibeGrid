import type {
  MobileCapability,
  MobileGrants,
} from "../../platform/tauri/mobile";

export type AccessOption = {
  key: MobileCapability;
  label: string;
  detail: string;
  risk: boolean;
};

export const ACCESS_OPTIONS: AccessOption[] = [
  {
    key: "view",
    label: "View",
    detail: "Read conversations, changed files and search results.",
    risk: false,
  },
  {
    key: "chat",
    label: "Chat",
    detail: "Start sessions, send messages and stop runs.",
    risk: false,
  },
  {
    key: "decide",
    label: "Answer requests",
    detail: "Allow once, deny, or answer an agent's question.",
    risk: false,
  },
  {
    key: "attach",
    label: "Attach files",
    detail: "Send photos and documents from the phone.",
    risk: false,
  },
  {
    key: "usage",
    label: "Usage",
    detail: "See token use, cost and plan limits.",
    risk: false,
  },
  {
    key: "manage",
    label: "Manage sessions",
    detail: "Rename, pin, archive or delete sessions, and add worktrees.",
    risk: true,
  },
  {
    key: "edit",
    label: "Edit files",
    detail: "Save changes to project files directly.",
    risk: true,
  },
  {
    key: "gitWrite",
    label: "Commit and push",
    detail: "Stage, commit and push. Git hooks run on this computer.",
    risk: true,
  },
  {
    key: "restore",
    label: "Restore checkpoints",
    detail: "Undo a session's file changes. You confirm each one here.",
    risk: true,
  },
  {
    key: "delegate",
    label: "Give Crew tasks",
    detail: "Start work for a teammate, which can use your plan.",
    risk: true,
  },
  {
    key: "export",
    label: "Export conversations",
    detail: "Copy conversation text to other apps on the phone.",
    risk: true,
  },
  {
    key: "preview",
    label: "View local previews",
    detail: "See pictures of a dev server you share from the browser pane.",
    risk: true,
  },
  {
    key: "shell",
    label: "Terminal",
    detail:
      "Run any command as you on this computer. You still open each terminal here.",
    risk: true,
  },
];

export const EVERYDAY: MobileCapability[] = [
  "view",
  "chat",
  "decide",
  "attach",
  "usage",
];

export const accessLabel = (key: MobileCapability): string =>
  ACCESS_OPTIONS.find((option) => option.key === key)?.label ?? key;

export function toggleAccess(
  current: readonly MobileCapability[],
  key: MobileCapability,
  on: boolean,
): MobileCapability[] {
  if (key === "view" && !on) return [];
  const next = new Set(current);
  if (on) next.add("view").add(key);
  else next.delete(key);
  return ACCESS_OPTIONS.map((option) => option.key).filter((entry) =>
    next.has(entry),
  );
}

export function withAccess(
  grants: MobileGrants,
  project: string,
  access: MobileCapability[],
): MobileGrants {
  const next = { ...grants };
  if (access.length > 0) next[project] = access;
  else delete next[project];
  return next;
}

export function sameGrants(a: MobileGrants, b: MobileGrants): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        b[key]?.length === a[key].length &&
        a[key].every((entry) => b[key].includes(entry)),
    )
  );
}

const PROBLEMS: Record<string, { title: string; fix: string }> = {
  tailscale_missing: {
    title: "Tailscale isn't installed",
    fix: "Install Tailscale on this computer, then check again.",
  },
  tailscale_failed: {
    title: "Tailscale didn't answer",
    fix: "Open the Tailscale app, then check again.",
  },
  tailscale_timeout: {
    title: "Tailscale took too long to answer",
    fix: "Open the Tailscale app, then check again.",
  },
  tailscale_unreadable: {
    title: "This Tailscale version isn't supported",
    fix: "Update Tailscale, then check again.",
  },
  tailscale_signed_out: {
    title: "Tailscale is signed out",
    fix: "Sign in to the Tailscale app with the account your phone uses.",
  },
  tailscale_stopped: {
    title: "Tailscale is off",
    fix: "Turn on Tailscale, then check again.",
  },
  dns_missing: {
    title: "This computer has no Tailscale name",
    fix: "Turn on MagicDNS in the Tailscale admin console.",
  },
  https_disabled: {
    title: "HTTPS certificates are off for your Tailscale network",
    fix: "Phones can't pair until this is on. Open the Tailscale DNS page, choose Enable HTTPS, then check again.",
  },
  port_in_use: {
    title: "Another program already uses this port",
    fix: "Choose a different port below. The other program was left alone.",
  },
  port_not_allowed: {
    title: "This port can't be used",
    fix: "Choose port 443, 8443 or 10000.",
  },
  serve_missing: {
    title: "The private address stopped",
    fix: "Check again to restart it.",
  },
  serve_conflict: {
    title: "Tailscale already serves something on this port",
    fix: "Choose a different port. The existing service was left alone.",
  },
  serve_unreadable: {
    title: "Tailscale's settings couldn't be read",
    fix: "Update Tailscale, then check again.",
  },
  serve_failed: {
    title: "Tailscale couldn't open the private address",
    fix: "Check that you may use Tailscale Serve, then check again.",
  },
  serve_not_enabled: {
    title: "Tailscale Serve isn't enabled",
    fix: "Enable Serve for this device in the Tailscale admin console.",
  },
  serve_needs_operator: {
    title: "Tailscale needs permission on this computer",
    fix: "Run “sudo tailscale set --operator=$USER” in a terminal, then check again.",
  },
  serve_still_present: {
    title: "The old address is still closing",
    fix: "Wait a moment, then check again.",
  },
  public_funnel: {
    title: "This port is open to the internet",
    fix: "Turn off Tailscale Funnel for this port. Phone access stays off until then.",
  },
  identity_changed: {
    title: "This computer's Tailscale address changed",
    fix: "Check again to see the new address.",
  },
  origin_changed: {
    title: "This computer's Tailscale address changed",
    fix: "Confirm the new address below, then pair your phones again.",
  },
  storage_failed: {
    title: "Phone access couldn't save its settings",
    fix: "Free some disk space, then check again.",
  },
  cancelled: {
    title: "The check was stopped",
    fix: "Check again when you're ready.",
  },
};

export const problemText = (code: string) =>
  PROBLEMS[code] ?? {
    title: "Phone access needs attention",
    fix: "Check again. If this keeps happening, turn phone access off and on.",
  };

const SIGNALS: Record<string, string> = {
  pairing: "failed pairing attempts",
  proof: "failed sign-ins",
  denied: "blocked requests",
};

export const signalText = (signals: Record<string, number>): string[] =>
  Object.entries(signals)
    .filter(([, count]) => count >= 5)
    .map(([kind, count]) => `${count} ${SIGNALS[kind] ?? "blocked requests"}`);

const OPERATIONS: Record<string, string> = {
  create: "New session",
  send: "Message",
  steer: "Guidance",
  stop: "Stop",
  decide: "Request answer",
  answer: "Question answer",
  save: "File edit",
  stage: "Stage files",
  unstage: "Unstage files",
  commit: "Commit",
  push: "Push",
  openShell: "Open terminal",
  closeShell: "Close terminal",
  shellLease: "Terminal allowed",
  deleteSession: "Delete session",
  restoreCheckpoint: "Checkpoint restore",
  createWorktree: "New worktree",
  delegate: "Crew task",
  pair: "Pairing",
  grants: "Access change",
  revoke: "Phone removal",
  proof: "Sign-in",
  export: "Conversation export",
};

export const operationText = (operation: string): string =>
  OPERATIONS[operation] ??
  operation
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (letter) => letter.toUpperCase());

export function remaining(until: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
