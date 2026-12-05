import { trackFeatureAction } from "../../telemetry/telemetry";
import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  appsnapCaptureCurrent,
  appsnapCaptureWindow,
  appsnapErrorMessage,
  subscribeAppSnap,
  type AppSnapWindow,
} from "../../../platform/tauri/appsnap";
import { unlistenQuietly } from "../../../platform/tauri/events";
import { loadAppSnapExclusions } from "../../settings/model/settings";

type Attempt = { kind: "current" } | { kind: "window"; id: number };

/** Workspace-side AppSnap: capture, picker, permission dialog, shortcut events. */
export function useWorkspaceAppSnap({
  routeCapture,
  notifyError,
}: {
  routeCapture: (path: string) => void | Promise<void>;
  notifyError: (message: string) => void;
}) {
  const [picker, setPicker] = useState<AppSnapWindow[] | null>(null);
  const [permission, setPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const routeRef = useRef(routeCapture);
  routeRef.current = routeCapture;
  const notifyRef = useRef(notifyError);
  notifyRef.current = notifyError;
  const inFlight = useRef(false);
  const lastAttempt = useRef<Attempt>({ kind: "current" });

  const run = useCallback(async (attempt: Attempt) => {
    // One capture at a time: the host tombstones older results, and a second
    // invoke while the first is running would only confuse the user.
    if (!isTauri() || inFlight.current) return;
    inFlight.current = true;
    lastAttempt.current = attempt;
    setBusy(true);
    try {
      const exclusions = loadAppSnapExclusions();
      const outcome =
        attempt.kind === "current"
          ? await appsnapCaptureCurrent(exclusions, false)
          : await appsnapCaptureWindow(attempt.id, exclusions, false);
      switch (outcome.status) {
        case "captured":
          trackFeatureAction("appsnap", "appsnap_captured");
          setPicker(null);
          setPermission(false);
          await routeRef.current(outcome.path);
          break;
        case "picker":
          setPicker(outcome.windows);
          break;
        case "superseded":
          break;
        case "error":
          if (outcome.code === "permission_denied") setPermission(true);
          else notifyRef.current(appsnapErrorMessage(outcome.code));
          break;
      }
    } catch (reason) {
      notifyRef.current(String(reason));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const captureCurrent = useCallback(() => run({ kind: "current" }), [run]);
  const chooseWindow = useCallback((id: number) => run({ kind: "window", id }), [
    run,
  ]);
  const retry = useCallback(() => {
    setPermission(false);
    void run(lastAttempt.current);
  }, [run]);

  // Shortcut captures report through events; the View menu item asks for the
  // same capture as the shortcut, so both paths share one handler.
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let stopMenu: UnlistenFn | void;
    const menuSubscription = listen("capture_app_window", () => {
      if (active) void run({ kind: "current" });
    })
      .then((stop) => {
        if (active) stopMenu = stop;
        else unlistenQuietly(stop);
      })
      .catch(console.error);
    const release = subscribeAppSnap({
      onCaptured: ({ path }) => {
        if (!active) return;
        trackFeatureAction("appsnap", "appsnap_captured");
        setPicker(null);
        void routeRef.current(path);
      },
      onPicker: (windows) => {
        if (active) setPicker(windows);
      },
      onError: ({ code }) => {
        if (!active) return;
        if (code === "permission_denied") setPermission(true);
        else notifyRef.current(appsnapErrorMessage(code));
      },
    });
    return () => {
      active = false;
      release();
      void menuSubscription
        .then(() => unlistenQuietly(stopMenu))
        .catch(console.error);
    };
  }, [run]);

  return {
    picker,
    permission,
    busy,
    captureCurrent,
    chooseWindow,
    retry,
    dismissPicker: () => setPicker(null),
    dismissPermission: () => setPermission(false),
  };
}
