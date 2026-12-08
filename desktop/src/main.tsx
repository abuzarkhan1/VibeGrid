import React, { useLayoutEffect } from "react";
import { startAnalytics, trackAppError, trackStartup } from "./features/telemetry/telemetry";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
// TEMPORARY: remove with src/debugMonoScroll.ts.
if (import.meta.env.DEV) void import("./debugVibeScroll");
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { initAppearance } from "./features/settings/model/appearance";
import { loadAppIcon } from "./features/settings/model/appIcon";
import { applyAppIcon } from "./platform/tauri/appIcon";
import { initSounds } from "./features/settings/model/sounds";
import { initTypography } from "./features/settings/model/typography";
import {
  abortQuit,
  askQuitConfirmation,
  commitQuit,
  loadBootWorkspace,
  reportQuitPoll,
} from "./app/model/appLifecycle";
import { homeDir } from "./platform/tauri/fs";
import { setHomeDir } from "./shared/lib/paths";
import { installNativeContextMenuGuard } from "./shared/lib/nativeContextMenu";
import { reportRuntimeError } from "./shared/lib/runtimeDiagnostics";
import { AppErrorBoundary } from "./shared/ui/AppErrorBoundary";
import { consumeInstalledUpdate } from "./app/model/updateNotice";
import { initializeProviderBinaryPaths } from "./features/providers/model/providerBinaryPaths";
import { loadRemoteAutoReconnect } from "./features/settings/model/displayPrefs";
import { applySavedRemoteAutoReconnect } from "./features/connections/model/connections";
import {
  reconcileVibeRuns,
  shouldReconcileVibeRuns,
} from "./features/vibes/model/vibeRuns";
// Lets file commands reach a connected machine for `remote://` paths.
import "./features/connections/model/remoteCommands";
import "./styles/index.css";

performance.mark("vibegrid:bootstrap");

// WKWebView can deliver Tauri's injected bridge scripts a few milliseconds
// after the page's own modules start (and has missed them on some macOS 27
// launches). Every Tauri API reads `window.__TAURI_INTERNALS__`
// synchronously, so module-level calls are a race: checking once and calling
// `location.reload()` immediately can keep the app in a permanent reload loop,
// because each new document is checked again before the bridge has landed.
const BRIDGE_RETRY_KEY = "vibegrid.bridgeReloads";
const BRIDGE_WAIT_MS = 5_000;
const BRIDGE_RETRY_LIMIT = 1;

function tauriBridgeReady(): boolean {
  const bridge = (
    window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: unknown;
        metadata?: { currentWindow?: { label?: unknown } };
      };
    }
  ).__TAURI_INTERNALS__;
  return (
    typeof bridge?.invoke === "function" &&
    typeof bridge.metadata?.currentWindow?.label === "string"
  );
}

/** Wait for Tauri's init scripts without touching any Tauri API. */
async function waitForTauriBridge(): Promise<boolean> {
  const deadline = performance.now() + BRIDGE_WAIT_MS;
  while (!tauriBridgeReady() && performance.now() < deadline) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
  }
  return tauriBridgeReady();
}

// Tauri registers the webview-side half of each event listener with an eval
// that can lose the race against the listen() invoke response; unlistening
// such a torn listener throws `listeners[eventId].handlerId` from the injected
// script and aborts the Rust-side removal, surfacing as an unhandled rejection
// on every dev boot (StrictMode unmounts in the same tick as mount). Guard the
// injector so the Rust-side unlisten in _unlisten always runs. The plugin
// object is defineProperty-frozen on `window`, but this method is a plain
// property of it, so it stays mutable.
function patchTauriEventInternals() {
  const tauriEventInternals = (
    window as unknown as {
      __TAURI_EVENT_PLUGIN_INTERNALS__?: {
        unregisterListener?: (event: string, eventId: number) => void;
      };
    }
  ).__TAURI_EVENT_PLUGIN_INTERNALS__;
  const rawUnregisterListener = tauriEventInternals?.unregisterListener;
  if (tauriEventInternals && rawUnregisterListener) {
    tauriEventInternals.unregisterListener = (event, eventId) => {
      try {
        rawUnregisterListener(event, eventId);
      } catch {
        // The listener never registered webview-side; the plugin:event|unlisten
        // invoke right after this call still removes it on the Rust side.
      }
    };
  }
}

function dismissBootSplash() {
  const splash = document.getElementById("boot-splash");
  if (!splash || splash.dataset.dismissed === "1") return;
  splash.dataset.dismissed = "1";
  const fade = () => {
    splash.classList.add("boot-splash-out");
    window.setTimeout(() => {
      splash.remove();
      performance.mark("vibegrid:ui-ready");
      performance.measure("vibegrid:navigation-to-ui", {
        start: 0,
        end: "vibegrid:ui-ready",
      });
      trackStartup(performance.now());
      // The menu-bar status item is built on the main thread and would
      // otherwise hold up the modules still streaming into this webview.
      void invoke("ui_ready").catch(() => undefined);
    }, 180);
  };
  // useLayoutEffect runs before paint. Two frames later the app is on
  // screen, so the fade reveals the UI.
  requestAnimationFrame(() => {
    requestAnimationFrame(fade);
  });
}

function BootGate({ children }: { children: React.ReactNode }) {
  useLayoutEffect(() => {
    dismissBootSplash();
  }, []);
  return children;
}

window.addEventListener("error", (event) => {
  trackAppError("frontend_error");
  reportRuntimeError("error", event.error ?? new Error(event.message));
});
window.addEventListener("unhandledrejection", (event) => {
  trackAppError("unhandled_rejection");
  reportRuntimeError("rejection", event.reason);
});

// Boot only once Tauri's bridge exists. Waiting a few milliseconds is cheap;
// calling getCurrentWebviewWindow()/invoke before the bridge lands throws and
// aborts boot, which is what previously produced the wall of red errors.
async function boot() {
  if (!(await waitForTauriBridge())) {
    const attempts = Number(sessionStorage.getItem(BRIDGE_RETRY_KEY) ?? 0);
    if (attempts < BRIDGE_RETRY_LIMIT) {
      sessionStorage.setItem(BRIDGE_RETRY_KEY, String(attempts + 1));
      location.reload();
      return;
    }
    sessionStorage.removeItem(BRIDGE_RETRY_KEY);
    // The Vite dev URL also loads in a normal browser, where no Tauri IPC
    // exists at all. Say that plainly instead of implying the desktop app
    // failed to boot.
    const inBrowser = /Safari|Chrome|Chromium|Firefox|Edg\//.test(
      navigator.userAgent,
    );
    const publicMessage = inBrowser
      ? "VibeGrid is a desktop app: this page only works inside its native " +
        "window. Launch it with `npm run tauri dev` and use the VibeGrid " +
        "window, not a browser tab."
      : `Tauri's injected bridge never became available in this webview ` +
        `(waited ${BRIDGE_WAIT_MS / 1000}s and reloaded once). Quit VibeGrid ` +
        "completely and run `npm run tauri dev` again.";
    reportRuntimeError("desktop only", new Error(publicMessage), {
      publicMessage,
    });
    return;
  }
  sessionStorage.removeItem(BRIDGE_RETRY_KEY);
  startAnalytics();

  // The event plugin registers its unlisten injector alongside the bridge.
  patchTauriEventInternals();

  // Let local boot IPC overlap loading/evaluating the workspace UI.
  const appLoaded = import("./app/App");

  initAppearance();
  initTypography();
  initSounds();
  installNativeContextMenuGuard();
  // Prime the real home directory before the first render so every `~/` file
  // reference resolves consistently. The IPC call is local and failures remain
  // best-effort, falling back to inference from a session's cwd.
  const homeDirPrimed = homeDir()
    .then(setHomeDir)
    .catch(() => {});
  const providerBinaryPathsPrimed = initializeProviderBinaryPaths().catch(
    () => undefined,
  );
  // After the bridge is up, apply the reconnect preference before any remote
  // request can revive a link the person disabled.
  const reconnectPrimed = applySavedRemoteAutoReconnect(
    (on) => invoke("remote_set_auto_reconnect", { on }),
    loadRemoteAutoReconnect(),
  );

  void listen<number>("quit_poll", (event) => {
    void reportQuitPoll(event.payload);
  });
  // Scoped to this window on purpose: a global `listen` is registered as `Any`,
  // which Tauri matches for every event regardless of the emitter's target, so
  // one dialog would become one per window.
  void getCurrentWebviewWindow().listen<{
    id: number;
    inFlight: number;
    chats: string[];
  }>("quit_confirm", (event) => {
    void askQuitConfirmation(
      event.payload.id,
      event.payload.inFlight,
      event.payload.chats,
    );
  });
  void listen<number>("quit_commit", (event) => {
    void commitQuit(event.payload);
  });
  void listen("quit_aborted", () => {
    abortQuit();
  });

  const bootSteps = {
    homeDir: false,
    providers: false,
    workspace: false,
    appChunk: false,
  };
  const markedHome = homeDirPrimed.then(() => {
    bootSteps.homeDir = true;
  });
  const markedProviders = providerBinaryPathsPrimed.then(() => {
    bootSteps.providers = true;
  });
  let booted = false;
  window.setTimeout(() => {
    if (booted) return;
    const pending = Object.entries(bootSteps)
      .filter(([, done]) => !done)
      .map(([step]) => step);
    const detail = pending.length
      ? `Waiting on: ${pending.join(", ")}`
      : "All boot steps settled but the app never rendered.";
    reportRuntimeError("still booting after 15s", new Error(detail), {
      publicMessage:
        "VibeGrid is taking longer than expected to start. Reload to try again.",
    });
  }, 15000);

  void Promise.all([
    markedHome,
    markedProviders,
    reconnectPrimed,
    loadBootWorkspace().then((workspace) => {
      bootSteps.workspace = true;
      return workspace;
    }),
    appLoaded.then((chunk) => {
      bootSteps.appChunk = true;
      return chunk;
    }),
  ]).then(
    ([
      ,
      ,
      ,
      { windowTransfer, resumed, history, historyCwd },
      { default: App },
    ]) => {
      if (
        shouldReconcileVibeRuns(
          getCurrentWebviewWindow().label,
          windowTransfer,
        )
      ) {
        reconcileVibeRuns();
      }
      booted = true;
      performance.mark("vibegrid:workspace-ready");
      // Compile the restored chats' grammars while React renders, so the
      // first screen's code is styled without waiting for the whole grammar.
      const restored = windowTransfer?.sessions ?? resumed?.sessions ?? [];
      const activeId = windowTransfer?.activeTabId ?? resumed?.activeTabId;
      const active = restored.find((session) => session.id === activeId);
      void import("./features/files/editor/codeHighlightPlugin")
        .then((module) =>
          module.warmCodeHighlightForSessions(active ? [active] : restored),
        )
        .catch(() => undefined);
      // The dock icon is native work that no first paint depends on; set it
      // after the window is on screen instead of holding the webview.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => void applyAppIcon(loadAppIcon()));
      });
      const installedUpdate = windowTransfer ? null : consumeInstalledUpdate();
      ReactDOM.createRoot(
        document.getElementById("root") as HTMLElement,
      ).render(
        <React.StrictMode>
          <AppErrorBoundary>
            <BootGate>
              <App
                windowTransfer={windowTransfer}
                resumed={resumed}
                installedUpdate={installedUpdate}
                history={history}
                historyCwd={historyCwd}
              />
            </BootGate>
          </AppErrorBoundary>
        </React.StrictMode>,
      );
    },
    (bootError: unknown) => {
      if (import.meta.env.DEV) console.error("BOOT FAILED", bootError);
      else console.error("VibeGrid boot failed");
      reportRuntimeError("BOOT FAILED", bootError);
    },
  );
}

void boot().catch((bootError: unknown) => {
  if (import.meta.env.DEV) console.error("BOOT FAILED", bootError);
  else console.error("VibeGrid boot failed");
  reportRuntimeError("BOOT FAILED", bootError);
});
