import { followSignatureUtilityStyle } from "../settings/model/workspaceStyle";
import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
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
import { FloatingVibeChat } from "./ui/FloatingVibeChat";
import { paintActiveTheme, startLibrary } from "../themes/library";
import { homeDir } from "../../platform/tauri/fs";
import { setHomeDir } from "../../shared/lib/paths";
import { installNativeContextMenuGuard } from "../../shared/lib/nativeContextMenu";
import "../../styles/index.css";

let appearanceKey = "";
function applyFloatingAppearance() {
  const nextKey = JSON.stringify([
    loadAccentColor(),
    loadThemeHue(),
    loadThemeSaturation(),
    loadThemeDarkLightness(),
    loadThemePreference(),
  ]);
  if (nextKey === appearanceKey) return;
  appearanceKey = nextKey;
  document.documentElement.classList.add("is-mac");
  applyAccentColor(loadAccentColor());
  applyThemeTint(loadThemeHue(), loadThemeSaturation());
  applyThemeDarkLightness(loadThemeDarkLightness());
  const scheme = applyThemePreference(loadThemePreference());
  paintActiveTheme();
  void getCurrentWindow()
    .setTheme(scheme)
    .catch(() => undefined);
}

startLibrary();
followSignatureUtilityStyle();
applyFloatingAppearance();
watchSystemColorScheme();
installNativeContextMenuGuard();
window.addEventListener("storage", applyFloatingAppearance);
void homeDir()
  .then(setHomeDir)
  .catch(() => undefined);
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <FloatingVibeChat onShown={applyFloatingAppearance} />
  </React.StrictMode>,
);
