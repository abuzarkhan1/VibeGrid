import { trackFeatureAction } from "../../telemetry/telemetry";
import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  appsnapCaptureCurrent,
  appsnapCaptureWindow,
  appsnapErrorMessage,
  subscribeAppSnap,
  type AppSnapWindow,
} from "../../../platform/tauri/appsnap";
import {
  loadAppSnapAudioLevels,
  loadAppSnapExclusions,
} from "../../settings/model/settings";
import { pushAppSnapLevel } from "../model/appsnapWindow";

type Attempt = { kind: "current" } | { kind: "window"; id: number };

/**
 * Composer-local AppSnap: its attachments menu captures a window into the
 * draft's staging, draws the level trail while the capture runs, and shows a
 * picker inside the composer window. Session routing belongs to the workspace.
 */
export function useComposerAppSnap({
  enabled,
  attach,
  onError,
}: {
  enabled: boolean;
  attach: (path: string) => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [picker, setPicker] = useState<AppSnapWindow[] | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [trailActive, setTrailActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const inFlight = useRef(false);

  useEffect(() => {
    if (!trailActive || !isTauri()) return;
    return subscribeAppSnap({
      onLevel: (level) =>
        setLevels((previous) => pushAppSnapLevel(previous, level.db)),
    });
  }, [trailActive]);

  const run = useCallback(async (attempt: Attempt) => {
    if (!isTauri() || inFlight.current || !enabledRef.current) return;
    inFlight.current = true;
    setBusy(true);
    errorRef.current(null);
    const trail = loadAppSnapAudioLevels();
    setLevels([]);
    setTrailActive(trail);
    try {
      const exclusions = loadAppSnapExclusions();
      const outcome =
        attempt.kind === "current"
          ? await appsnapCaptureCurrent(exclusions, trail)
          : await appsnapCaptureWindow(attempt.id, exclusions, trail);
      switch (outcome.status) {
        case "captured":
          trackFeatureAction("appsnap", "appsnap_captured");
          setPicker(null);
          await attachRef.current(outcome.path);
          break;
        case "picker":
          setPicker(outcome.windows);
          break;
        case "superseded":
          break;
        case "error":
          errorRef.current(appsnapErrorMessage(outcome.code));
          break;
      }
    } catch (reason) {
      errorRef.current(String(reason));
    } finally {
      inFlight.current = false;
      setBusy(false);
      setTrailActive(false);
      setLevels([]);
    }
  }, []);

  return {
    picker,
    levels,
    trailActive,
    busy,
    captureCurrent: useCallback(() => run({ kind: "current" }), [run]),
    chooseWindow: useCallback(
      (id: number) => run({ kind: "window", id }),
      [run],
    ),
    dismissPicker: () => setPicker(null),
  };
}
