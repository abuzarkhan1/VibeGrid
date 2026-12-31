import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/index.css";

type NativeEvent = { payload: Record<string, unknown> };

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const params = new URLSearchParams(location.search);
const callbacks = new Map<number, (event: NativeEvent) => void>();
const progressHandlers = new Set<number>();
const calls: string[] = [];
const announcements: string[] = [];
let nextId = 1;
let revision = 0;
let install: Deferred<boolean> | undefined;
let offered: { version: string; body?: string } | null = null;
let checkError = "";
let heldCheck: Deferred<void> | undefined;

const invoke = async (command: string, args: Record<string, unknown> = {}) => {
  calls.push(command);
  switch (command) {
    case "plugin:app|version":
      return "0.20.0";
    case "plugin:app|bundle_type":
      return params.get("bundle") ?? "app";
    case "plugin:event|listen":
      if (args.event === "vibegrid:update-progress")
        progressHandlers.add(Number(args.handler));
      return nextId++;
    case "plugin:updater|check":
      await heldCheck?.promise;
      if (checkError) throw new Error(checkError);
      return offered && { rid: 1, currentVersion: "0.20.0", rawJson: {}, ...offered };
    case "app_update_install":
      install = deferred<boolean>();
      return install.promise;
    default:
      return null;
  }
};

const emit = (phase: string, detail: Record<string, unknown> = {}) => {
  const payload = {
    revision: ++revision,
    phase,
    currentVersion: "0.20.0",
    version: offered?.version ?? "0.21.0",
    ...detail,
  };
  for (const id of progressHandlers) callbacks.get(id)?.({ payload });
};

Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback(handler: (event: NativeEvent) => void) {
      const id = nextId++;
      callbacks.set(id, handler);
      return id;
    },
    invoke,
  },
});

const updater = await import("../../src/app/model/updater");
const { AppUpdateDialog } = await import("../../src/app/shell/AppUpdateDialog");
const { SidebarUpdateFooter, UpdateRailButton } = await import(
  "../../src/app/shell/SidebarUpdate"
);
const { GeneralPage } = await import(
  "../../src/features/settings/ui/pages/general"
);

const control = {
  calls,
  announcements,
  async offer(version: string, body?: string) {
    offered = { version, body };
    checkError = "";
    await updater.runUpdateFlow(false);
  },
  withdraw() {
    offered = null;
  },
  failCheck(message: string) {
    checkError = message;
  },
  holdCheck() {
    heldCheck = deferred<void>();
  },
  releaseCheck() {
    heldCheck?.resolve();
    heldCheck = undefined;
  },
  emit,
  finishInstall() {
    install?.resolve(true);
  },
  failInstall(message: string) {
    emit("failed", { error: message });
    install?.reject(new Error(message));
  },
};
Object.assign(window, { updates: control });

declare global {
  interface Window {
    updates: typeof control;
  }
}

new MutationObserver(() => {
  const text =
    document.querySelector("[data-update-announcer]")?.textContent ?? "";
  if (text && announcements[announcements.length - 1] !== text) announcements.push(text);
}).observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
});

const width = Number(params.get("width") ?? 254);

function Surfaces() {
  const [update, setUpdate] = useState(
    params.has("installed")
      ? { version: params.get("installed") || "0.20.0" }
      : null,
  );
  const notice = {
    update,
    onOpenWhatsNew: (version: string) => calls.push(`whats-new:${version}`),
    onDismissUpdate: () => setUpdate(null),
  };
  return (
    <div className="flex h-full bg-background-base text-content">
      <nav
        aria-label="Shortcuts"
        className="sidebar-surface flex w-12 shrink-0 flex-col items-center justify-end border-r border-stroke bg-rail pb-3"
      >
        <UpdateRailButton {...notice} />
      </nav>
      <nav
        aria-label="Projects"
        style={{ width }}
        className="sidebar-surface flex shrink-0 flex-col border-r border-stroke bg-rail pb-2"
      >
        <div data-list className="min-h-0 flex-1 p-3 text-ui text-content-muted">
          Projects
        </div>
        <SidebarUpdateFooter {...notice} />
        <button type="button" className="mx-2 mt-2 h-8 rounded-md text-ui">
          Settings
        </button>
      </nav>
      {params.has("settings") ? (
        <div className="@container/settings min-w-0 flex-1 overflow-auto p-6">
          <GeneralPage
            onOpenWhatsNew={notice.onOpenWhatsNew}
            onOpenFeedback={() => {}}
          />
        </div>
      ) : null}
      <AppUpdateDialog />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Surfaces />);
