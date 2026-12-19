import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { IS_MAC } from "./platform";

export function useTrafficLightsVisible(): boolean {
  const [visible, setVisible] = useState(IS_MAC);

  useEffect(() => {
    if (!IS_MAC) return;

    let mounted = true;
    let latest = 0;
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      const sync = async () => {
        const request = ++latest;
        try {
          const fullscreen = await win.isFullscreen();
          if (mounted && request === latest) setVisible(!fullscreen);
        } catch {}
      };

      void sync();
      // EXTERNAL(Tauri): Tauri exposes no dedicated fullscreen-change event; native macOS
      // fullscreen transitions emit a resize event after updating fullscreen state.
      void win
        .onResized(sync)
        .then((stop) => {
          if (!mounted) {
            stop();
            return;
          }
          unlisten = stop;
          void sync();
        })
        .catch(() => {});
    } catch {}

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  return visible;
}
