import { followSignatureUtilityStyle } from "../settings/model/workspaceStyle";
import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_MAC } from "../../platform/tauri/platform";
import { installNativeContextMenuGuard } from "../../shared/lib/nativeContextMenu";
import {
  applyAccentColor,
  applyThemeDarkLightness,
  applyThemePreference,
  applyThemeTint,
  loadAccentColor,
  loadThemeDarkLightness,
  loadThemeHue,
  loadThemePreference,
  loadThemeSaturation,
  watchSystemColorScheme,
} from "../settings/model/appearance";
import { QuickGitPopup } from "./ui/QuickGitPopup";
import { QuickComposer } from "./ui/QuickComposer";
import { paintActiveTheme, startLibrary } from "../themes/library";
import "../../styles/index.css";

function applyAppearance() {
  document.documentElement.classList.toggle("is-mac", IS_MAC);
  applyAccentColor(loadAccentColor());
  applyThemeTint(loadThemeHue(), loadThemeSaturation());
  applyThemeDarkLightness(loadThemeDarkLightness());
  const scheme = applyThemePreference(loadThemePreference());
  paintActiveTheme();
  // EXTERNAL(Tauri): Tauri's native window appearance follows the window theme rather than page
  // CSS styling, so setTheme must be called explicitly to match the app theme.
  void getCurrentWindow()
    .setTheme(scheme)
    .catch(() => undefined);
}

startLibrary();
followSignatureUtilityStyle();
applyAppearance();
watchSystemColorScheme();
window.addEventListener("storage", (event) => {
  if (event.key === "vibegrid.colorScheme") applyAppearance();
});
installNativeContextMenuGuard();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {new URLSearchParams(window.location.search).get("popup") === "git" ? (
      <QuickGitPopup onShown={applyAppearance} />
    ) : (
      <QuickComposer onShown={applyAppearance} />
    )}
  </React.StrictMode>,
);
