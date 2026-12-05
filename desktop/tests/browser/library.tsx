import { createRoot } from "react-dom/client";
import { LibraryPanel } from "../../src/features/library";
import "../../src/styles/index.css";

// Exercise the real Library panel against an in-memory stand-in for the
// git-versioned host store. The fixture mirrors the core listing/mutation
// contract (dirs-first listing, per-directory children, rename/delete fan-out)
// so the panel's load/mutation discipline is tested with the native bridge
// isolated. Restores are recorded for the spec to assert.
const CWD = "/fixture/project";
const ROOT = "/fixture/data/library/project-0000000000000000";

type Node = { kind: "file" | "directory"; bytes: number[]; modifiedAt: string };

const store = new Map<string, Node>([
  ["Artifacts", { kind: "directory", bytes: [], modifiedAt: "2026-11-10T10:00:00Z" }],
  ["Artifacts/diagram.png", { kind: "file", bytes: [137, 80, 78, 71], modifiedAt: "2026-11-10T10:00:00Z" }],
  ["notes.md", { kind: "file", bytes: [35, 32, 78], modifiedAt: "2026-11-11T10:00:00Z" }],
  ["script.ts", { kind: "file", bytes: [99, 111, 100], modifiedAt: "2026-11-12T10:00:00Z" }],
]);

const restores: { relative: string; sha: string }[] = [];
const pushes: { url: string; at: string }[] = [];
const searches: { cwd: string; query: string; searchId: string }[] = [];
const cancellations: { cwd: string; searchId: string }[] = [];

// Mirrors `redact_remote_url` in the core: credentials never reach the panel.
const redact = (url: string) => {
  const match = url.match(/^([a-z]+:\/\/)([^/@]+)@(.+)$/i);
  if (!match) return url;
  const [, scheme, userinfo, hostPath] = match;
  if (!userinfo.includes(":") && !scheme.toLowerCase().startsWith("http")) return url;
  const user = userinfo.split(":")[0];
  return userinfo.includes(":") ? `${scheme}${user}:***@${hostPath}` : `${scheme}***@${hostPath}`;
};

let remote: string | null = null;
let remoteShown: string | null = null;
let pushError: string | null = null;
let retryAt: string | null = null;
let lastPushAt: string | null = null;
let pushFails = false;

const parentOf = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
};
const leafOf = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
};

function listChildren(dir: string) {
  const entries = [];
  for (const [path, node] of store) {
    if (parentOf(path) !== dir) continue;
    entries.push({
      name: leafOf(path),
      relativePath: path,
      kind: node.kind,
      sizeBytes: node.bytes.length,
      modifiedAt: node.modifiedAt,
    });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  return entries;
}

function searchEntries(query: string) {
  const needle = query.toLowerCase();
  return Array.from(store.entries())
    .filter(([path]) => path.toLowerCase().includes(needle))
    .map(([path, node]) => ({
      name: leafOf(path),
      relativePath: path,
      kind: node.kind,
      sizeBytes: node.bytes.length,
      modifiedAt: node.modifiedAt,
    }))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
}

function removeSubtree(path: string) {
  for (const key of Array.from(store.keys())) {
    if (key === path || key.startsWith(`${path}/`)) store.delete(key);
  }
}

const commitsFor = (relative: string | null) => [
  {
    sha: "a".repeat(40),
    message: relative ? `Update ${relative}` : "Update library",
    at: "2026-11-12T10:00:00Z",
    author: "VibeGrid Library",
  },
  {
    sha: "b".repeat(40),
    message: "Initialize library",
    at: "2026-11-09T09:00:00Z",
    author: "VibeGrid Library",
  },
];

const invoke = async (command: string, args: Record<string, unknown> = {}) => {
  const dir = typeof args.relative === "string" ? args.relative : "";
  if (command === "library_list") return listChildren(dir);
  if (command === "library_status") {
    return {
      root: ROOT,
      remoteConfigured: remote !== null,
      remoteUrl: remoteShown,
      lastPushAt,
      lastPushError: pushError,
      retryAt,
    };
  }
  if (command === "library_search") {
    searches.push({
      cwd: String(args.cwd),
      query: String(args.query),
      searchId: String(args.searchId),
    });
    return { entries: searchEntries(String(args.query)), truncated: false };
  }
  if (command === "library_cancel_search") {
    cancellations.push({
      cwd: String(args.cwd),
      searchId: String(args.searchId),
    });
    return null;
  }
  if (command === "library_set_remote") {
    const url = String(args.url).trim();
    const supported =
      /^(https:\/\/|ssh:\/\/|file:\/\/|\/)/.test(url) || /^[^/@\s]+@[^/@\s:]+:\S+$/.test(url);
    if (!supported) throw new Error(`Remote "${url}" is not supported.`);
    remote = url;
    remoteShown = redact(url);
    pushError = null;
    retryAt = null;
    lastPushAt = null;
    return remoteShown;
  }
  if (command === "library_push") {
    if (!remote) throw new Error("Add a remote before pushing.");
    if (retryAt && Date.parse(retryAt) > Date.now()) {
      throw new Error(`Push is paused until ${retryAt} after repeated failures.`);
    }
    pushes.push({ url: remote, at: new Date().toISOString() });
    if (pushFails) {
      pushError = "remote rejected the push";
      retryAt = new Date(Date.now() + 30_000).toISOString();
      throw new Error(pushError);
    }
    lastPushAt = new Date().toISOString();
    pushError = null;
    retryAt = null;
    return "c".repeat(40);
  }
  if (command === "library_mkdir") {
    const path = String(args.relative);
    if (store.has(path)) throw new Error("Already exists");
    store.set(path, { kind: "directory", bytes: [], modifiedAt: "2026-11-13T10:00:00Z" });
    return "c".repeat(40);
  }
  if (command === "library_write") {
    const path = String(args.relative);
    const bytes = Array.isArray(args.bytes) ? (args.bytes as number[]) : [];
    store.set(path, { kind: "file", bytes, modifiedAt: "2026-11-13T10:00:00Z" });
    return "d".repeat(40);
  }
  if (command === "library_read") {
    const node = store.get(String(args.relative));
    if (!node || node.kind !== "file") throw new Error("Not found");
    return node.bytes;
  }
  if (command === "library_rename") {
    const from = String(args.from);
    const to = String(args.to);
    const node = store.get(from);
    if (!node) throw new Error("Not found");
    if (store.has(to)) throw new Error("Already exists");
    const moves: [string, Node][] = [];
    for (const [key, value] of store) {
      if (key === from) moves.push([to, value]);
      else if (key.startsWith(`${from}/`)) moves.push([`${to}/${key.slice(from.length + 1)}`, value]);
    }
    removeSubtree(from);
    for (const [key, value] of moves) store.set(key, value);
    return "e".repeat(40);
  }
  if (command === "library_delete") {
    removeSubtree(String(args.relative));
    return "f".repeat(40);
  }
  if (command === "library_history") {
    return commitsFor(typeof args.relative === "string" ? args.relative : null);
  }
  if (command === "library_restore") {
    restores.push({ relative: String(args.relative), sha: String(args.sha) });
    return "9".repeat(40);
  }
  if (command === "plugin:event|unlisten") return;
  if (command.startsWith("plugin:event|")) return 0;
  throw new Error(`Unavailable fixture service: ${command}`);
};

Object.assign(window, {
  __libraryRestores: restores,
  __libraryPushes: pushes,
  __librarySearches: searches,
  __libraryCancellations: cancellations,
  __libraryPushFails: (fails: boolean) => {
    pushFails = fails;
  },
  __libraryStore: store,
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke,
  },
});

window.addEventListener("error", (event) => {
  const log = document.createElement("pre");
  log.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding:16px;overflow:auto";
  log.textContent = event.error?.stack ?? event.message;
  document.body.append(log);
});

createRoot(document.getElementById("root")!).render(<LibraryPanel cwd={CWD} />);