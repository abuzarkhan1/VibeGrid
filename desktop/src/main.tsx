import React, { useLayoutEffect } from "react";
import { startAnalytics, trackAppError, trackStartup } from "./features/telemetry/telemetry";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
if (import.meta.env.DEV) void import("./debugVibeScroll");
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { initAppearance } from "./features/settings/model/appearance";
import { applyCachedCustomThemePaletteSync } from "./features/teammates/model/crewAppearance";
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
import {
  isResizeObserverLoopError,
  reportRuntimeError,
} from "./shared/lib/runtimeDiagnostics";
import { AppErrorBoundary } from "./shared/ui/AppErrorBoundary";
import { consumeInstalledUpdate } from "./app/model/updateNotice";
import { initializeProviderBinaryPaths } from "./features/providers/model/providerBinaryPaths";
import { loadRemoteAutoReconnect } from "./features/settings/model/displayPrefs";
import { applySavedRemoteAutoReconnect } from "./features/connections/model/connections";
import {
  reconcileVibeRuns,
  shouldReconcileVibeRuns,
} from "./features/vibes/model/vibeRuns";
import "./features/connections/model/remoteCommands";
import "./styles/index.css";

performance.mark("vibegrid:bootstrap");

// EXTERNAL(WKWebView / Tauri): WKWebView can deliver Tauri's __TAURI_INTERNALS__ init scripts
// after ES modules start (or miss them on macOS 27), causing synchronous Tauri API calls or
// immediate reloads to race.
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

async function waitForTauriBridge(): Promise<boolean> {
  const deadline = performance.now() + BRIDGE_WAIT_MS;
  while (!tauriBridgeReady() && performance.now() < deadline) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
  }
  return tauriBridgeReady();
}

// EXTERNAL(Tauri / React): Tauri's eval-based webview listener registration can lose a race
// with unlisten() (especially under React StrictMode double-mount), throwing and aborting
// Rust-side unlisten unless patched.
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
      // EXTERNAL(Tauri / macOS): Building Tauri's macOS menu-bar status item runs on the main
      // thread and stalls webview module loading if triggered before boot settles.
      void invoke("ui_ready").catch(() => undefined);
    }, 180);
  };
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
  // EXTERNAL(Browser / DOM): Browsers emit benign ResizeObserver loop error notifications that
  // should not be treated as crashes.
  if (isResizeObserverLoopError(event.message)) {
    event.preventDefault();
    return;
  }
  trackAppError("frontend_error");
  reportRuntimeError("error", event.error ?? new Error(event.message));
});
window.addEventListener("unhandledrejection", (event) => {
  trackAppError("unhandled_rejection");
  reportRuntimeError("rejection", event.reason);
});

async function boot() {
  if (!(await waitForTauriBridge())) {
    const attempts = Number(sessionStorage.getItem(BRIDGE_RETRY_KEY) ?? 0);
    if (attempts < BRIDGE_RETRY_LIMIT) {
      sessionStorage.setItem(BRIDGE_RETRY_KEY, String(attempts + 1));
      location.reload();
      return;
    }
    sessionStorage.removeItem(BRIDGE_RETRY_KEY);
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

  patchTauriEventInternals();

  const appLoaded = import("./app/App");

  initAppearance();
  applyCachedCustomThemePaletteSync();
  initTypography();
  initSounds();
  installNativeContextMenuGuard();
  const homeDirPrimed = homeDir()
    .then(setHomeDir)
    .catch(() => {});
  const providerBinaryPathsPrimed = initializeProviderBinaryPaths().catch(
    () => undefined,
  );
  const reconnectPrimed = applySavedRemoteAutoReconnect(
    (on) => invoke("remote_set_auto_reconnect", { on }),
    loadRemoteAutoReconnect(),
  );

  void listen<number>("quit_poll", (event) => {
    void reportQuitPoll(event.payload);
  });
  // EXTERNAL(Tauri): Tauri's global listen() registers with target Any and fires in every
  // window regardless of emitter target, so per-window events must use
  // getCurrentWebviewWindow().listen().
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
      const restored = windowTransfer?.sessions ?? resumed?.sessions ?? [];
      const activeId = windowTransfer?.activeTabId ?? resumed?.activeTabId;
      const active = restored.find((session) => session.id === activeId);
      void import("./features/files/editor/codeHighlightPlugin")
        .then((module) =>
          module.warmCodeHighlightForSessions(active ? [active] : restored),
        )
        .catch(() => undefined);
      // EXTERNAL(macOS / Tauri): Setting the native macOS dock icon blocks webview work if
      // invoked before first paint.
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
