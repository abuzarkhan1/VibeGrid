import { presetWallpaper } from "./wallpapers";
import { clearActiveSelection } from "../../themes/library";
import { defaultStyle, updateWorkspaceStyle } from "./workspaceStyle";
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  applyChatBackground,
  applyChatBackgroundEmptyOpacity,
  applyChatBackgroundSessionOpacity,
  applyChatBackgroundScope,
  applyDiffPalette,
  applyAccentColor,
  applyThemeDarkLightness,
  applyThemePreference,
  applyThemeTint,
  ACCENT_COLOR_DEFAULT,
  CHAT_BACKGROUND_EMPTY_OPACITY_DEFAULT,
  CHAT_BACKGROUND_SESSION_OPACITY_DEFAULT,
  CHAT_BACKGROUND_SCOPE_DEFAULT,
  THEME_PREFERENCE_DEFAULT,
  THEME_PREFERENCE_CHANGE_EVENT,
  loadAccentColor,
  loadChatBackgroundEmptyOpacity,
  loadChatBackgroundPath,
  loadChatBackgroundSessionOpacity,
  loadChatBackgroundScope,
  loadDiffPalette,
  loadNewThreadBackgroundEffect,
  loadThemeDarkLightness,
  loadThemePreference,
  loadThemeHue,
  loadThemeSaturation,
  saveAccentColor,
  saveChatBackgroundEmptyOpacity,
  saveChatBackgroundPath,
  saveChatBackgroundSessionOpacity,
  saveChatBackgroundScope,
  saveDiffPalette,
  setNewThreadBackgroundEffect,
  saveThemeDarkLightness,
  saveThemePreference,
  saveThemeHue,
  saveThemeSaturation,
  loadShowExcludedFiles,
  saveShowExcludedFiles,
  SHOW_EXCLUDED_FILES_DEFAULT,
  loadComposerFrost,
  saveComposerFrost,
  COMPOSER_FROST_DEFAULT,
  subscribeComposerFrost,
  THEME_DARK_LIGHTNESS_DEFAULT,
  THEME_HUE_DEFAULT,
  THEME_SATURATION_DEFAULT,
  type ThemePreference,
  type ChatBackgroundScope,
  DIFF_PALETTE_DEFAULT,
  type DiffPalette,
  NEW_THREAD_BACKGROUND_EFFECT_DEFAULT,
  type NewThreadBackgroundEffect,
} from "./appearance";
import {
  APP_ICON_DEFAULT,
  loadAppIcon,
  saveAppIcon,
  type AppIcon,
} from "./appIcon";
import {
  pickAndSaveChatBackground,
  removeChatBackground,
} from "../../projects/model/chatBackground";
import {
  applyUiScale,
  loadUiScale,
  saveUiScale,
  subscribeUiScale,
  UI_SCALE_DEFAULT,
} from "./uiScale";
import {
  BASE_FONT_SIZE_DEFAULT,
  CHAT_WIDTH_DEFAULT,
  TERMINAL_FONT_SIZE_DEFAULT,
  UI_FONT_DEFAULT,
  loadBaseFontSize,
  loadChatWidth,
  loadTerminalFontFamily,
  loadTerminalFontSize,
  loadUiFont,
  saveBaseFontSize,
  saveChatWidth,
  saveTerminalFontFamily,
  saveTerminalFontSize,
  saveUiFont,
  type ChatWidth,
  type UiFont,
} from "./typography";
import { applyAppIcon } from "../../../platform/tauri/appIcon";
import {
  loadCollapsedProjectRailMode,
  saveCollapsedProjectRailMode,
  COLLAPSED_PROJECT_RAIL_MODE_DEFAULT,
  type CollapsedProjectRailMode,
} from "./settings";

export function useAppearanceSettings(
  controlledCollapsedProjectRailMode?: CollapsedProjectRailMode,
  onControlledCollapsedProjectRailModeChange?: (
    mode: CollapsedProjectRailMode,
  ) => void,
) {
  const [themePreference, setThemePreference] =
    useState<ThemePreference>(loadThemePreference);
  const [accentColor, setAccentColor] = useState(loadAccentColor);
  const [themeHue, setThemeHue] = useState(loadThemeHue);
  const [themeSaturation, setThemeSaturation] = useState(loadThemeSaturation);
  const [themeDarkLightness, setThemeDarkLightness] = useState(
    loadThemeDarkLightness,
  );
  const [appIcon, setAppIcon] = useState<AppIcon>(loadAppIcon);
  const [showExcludedFiles, setShowExcludedFiles] = useState(
    loadShowExcludedFiles,
  );
  const composerFrost = useSyncExternalStore(
    subscribeComposerFrost,
    loadComposerFrost,
    () => COMPOSER_FROST_DEFAULT,
  );
  const [chatBackgroundPath, setChatBackgroundPath] = useState(
    loadChatBackgroundPath,
  );
  const [importedWallpaper, setImportedWallpaper] = useState(() => {
    if (chatBackgroundPath && !presetWallpaper(chatBackgroundPath)) return chatBackgroundPath;
    try {
      return localStorage.getItem("vibegrid.importedWallpaper");
    } catch {
      return null;
    }
  });
  const [chatBackgroundEmptyOpacity, setChatBackgroundEmptyOpacity] = useState(
    loadChatBackgroundEmptyOpacity,
  );
  const [chatBackgroundSessionOpacity, setChatBackgroundSessionOpacity] =
    useState(loadChatBackgroundSessionOpacity);
  const [chatBackgroundScope, setChatBackgroundScope] =
    useState<ChatBackgroundScope>(loadChatBackgroundScope);
  const [diffPalette, setDiffPalette] = useState<DiffPalette>(loadDiffPalette);
  const [newThreadBackgroundEffect, setBackgroundEffect] =
    useState<NewThreadBackgroundEffect>(loadNewThreadBackgroundEffect);
  const [chatBackgroundBusy, setChatBackgroundBusy] = useState(false);
  const [chatBackgroundError, setChatBackgroundError] = useState<string | null>(
    null,
  );
  const [uiScale, setUiScale] = useState(loadUiScale);
  const [chatWidth, setChatWidth] = useState<ChatWidth>(loadChatWidth);
  const [baseFontSize, setBaseFontSize] = useState(loadBaseFontSize);
  const [uiFont, setUiFont] = useState<UiFont>(loadUiFont);
  const [terminalFontSize, setTerminalFontSize] = useState(loadTerminalFontSize);
  const [terminalFontFamily, setTerminalFontFamily] = useState(
    loadTerminalFontFamily,
  );
  const [storedCollapsedProjectRailMode, setStoredCollapsedProjectRailMode] =
    useState<CollapsedProjectRailMode>(loadCollapsedProjectRailMode);
  const collapsedProjectRailMode =
    controlledCollapsedProjectRailMode ?? storedCollapsedProjectRailMode;

  useEffect(() => subscribeUiScale(() => setUiScale(loadUiScale())), []);
  useEffect(() => {
    const sync = () => setThemePreference(loadThemePreference());
    window.addEventListener(THEME_PREFERENCE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(THEME_PREFERENCE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const onThemePreference = useCallback((next: ThemePreference) => {
    applyThemePreference(next);
    saveThemePreference(next);
    setThemePreference(next);
  }, []);

  const onAccentColor = useCallback((value: string | null) => {
    const next = applyAccentColor(value);
    saveAccentColor(next);
    setAccentColor(next);
    const backgroundPath = loadChatBackgroundPath();
    if (
      backgroundPath &&
      document.documentElement.classList.contains("has-chat-background")
    ) {
      applyChatBackground(backgroundPath);
    }
  }, []);

  const onTint = useCallback((hue: number, saturation: number) => {
    const next = applyThemeTint(hue, saturation);
    saveThemeHue(next.hue);
    saveThemeSaturation(next.saturation);
    setThemeHue(next.hue);
    setThemeSaturation(next.saturation);
  }, []);

  const onDarkLightness = useCallback((value: number) => {
    const next = applyThemeDarkLightness(value);
    saveThemeDarkLightness(next);
    setThemeDarkLightness(next);
  }, []);

  const onAppIcon = useCallback((next: AppIcon) => {
    saveAppIcon(next);
    setAppIcon(next);
    void applyAppIcon(next);
  }, []);

  const onShowExcludedFiles = useCallback((next: boolean) => {
    saveShowExcludedFiles(next);
    setShowExcludedFiles(next);
  }, []);

  const onComposerFrost = saveComposerFrost;

  const onSelectChatBackground = useCallback((path: string | null) => {
    setChatBackgroundError(null);
    saveChatBackgroundPath(path);
    applyChatBackground(path);
    setChatBackgroundPath(path);
  }, []);

  useEffect(() => {
    const path = importedWallpaper;
    try {
      if (path) localStorage.setItem("vibegrid.importedWallpaper", path);
      else localStorage.removeItem("vibegrid.importedWallpaper");
    } catch {
        }
  }, [importedWallpaper]);

  const onChooseChatBackground = useCallback(async () => {
    setChatBackgroundBusy(true);
    setChatBackgroundError(null);
    try {
      const path = await pickAndSaveChatBackground();
      if (!path) return;
      setImportedWallpaper(path);
      onSelectChatBackground(path);
    } catch (error) {
      setChatBackgroundError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setChatBackgroundBusy(false);
    }
  }, [onSelectChatBackground]);

  const onClearChatBackground = useCallback(async () => {
    setChatBackgroundBusy(true);
    setChatBackgroundError(null);
    try {
      if (importedWallpaper) await removeChatBackground();
      setImportedWallpaper(null);
      if (chatBackgroundPath === importedWallpaper) onSelectChatBackground(null);
    } catch (error) {
      setChatBackgroundError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setChatBackgroundBusy(false);
    }
  }, [onSelectChatBackground, importedWallpaper, chatBackgroundPath]);

  const onChatBackgroundEmptyOpacity = useCallback((percent: number) => {
    const next = applyChatBackgroundEmptyOpacity(percent / 100);
    saveChatBackgroundEmptyOpacity(next);
    setChatBackgroundEmptyOpacity(next);
  }, []);

  const onChatBackgroundSessionOpacity = useCallback((percent: number) => {
    const next = applyChatBackgroundSessionOpacity(percent / 100);
    saveChatBackgroundSessionOpacity(next);
    setChatBackgroundSessionOpacity(next);
  }, []);

  const onChatBackgroundScope = useCallback((next: ChatBackgroundScope) => {
    applyChatBackgroundScope(next);
    saveChatBackgroundScope(next);
    setChatBackgroundScope(next);
  }, []);

  const onDiffPalette = useCallback((next: DiffPalette) => {
    applyDiffPalette(next);
    saveDiffPalette(next);
    setDiffPalette(next);
  }, []);

  const onNewThreadBackgroundEffect = useCallback(
    (next: NewThreadBackgroundEffect) => {
      setNewThreadBackgroundEffect(next);
      setBackgroundEffect(next);
    },
    [],
  );

  const onUiScale = useCallback((percent: number) => {
    const next = saveUiScale(percent / 100);
    setUiScale(next);
    void applyUiScale(next);
  }, []);

  const onChatWidth = useCallback((next: ChatWidth) => {
    setChatWidth(saveChatWidth(next));
  }, []);

  const onBaseFontSize = useCallback((next: number) => {
    setBaseFontSize(saveBaseFontSize(next));
  }, []);

  const onUiFont = useCallback((next: UiFont) => {
    setUiFont(saveUiFont(next));
  }, []);

  const onTerminalFontSize = useCallback((next: number) => {
    setTerminalFontSize(saveTerminalFontSize(next));
  }, []);

  const onTerminalFontFamily = useCallback((next: string) => {
    setTerminalFontFamily(saveTerminalFontFamily(next));
  }, []);

  const onCollapsedProjectRailMode = useCallback(
    (next: CollapsedProjectRailMode) => {
      saveCollapsedProjectRailMode(next);
      setStoredCollapsedProjectRailMode(next);
      onControlledCollapsedProjectRailModeChange?.(next);
    },
    [onControlledCollapsedProjectRailModeChange],
  );

  const restoreDefaults = useCallback(() => {
    updateWorkspaceStyle(defaultStyle);
    onThemePreference(THEME_PREFERENCE_DEFAULT);
    clearActiveSelection();
    onAccentColor(ACCENT_COLOR_DEFAULT);
    onTint(THEME_HUE_DEFAULT, THEME_SATURATION_DEFAULT);
    onDarkLightness(THEME_DARK_LIGHTNESS_DEFAULT);
    onShowExcludedFiles(SHOW_EXCLUDED_FILES_DEFAULT);
    onComposerFrost(COMPOSER_FROST_DEFAULT);
    onChatBackgroundEmptyOpacity(
      Math.round(CHAT_BACKGROUND_EMPTY_OPACITY_DEFAULT * 100),
    );
    onChatBackgroundSessionOpacity(
      Math.round(CHAT_BACKGROUND_SESSION_OPACITY_DEFAULT * 100),
    );
    onChatBackgroundScope(CHAT_BACKGROUND_SCOPE_DEFAULT);
    onDiffPalette(DIFF_PALETTE_DEFAULT);
    onNewThreadBackgroundEffect(NEW_THREAD_BACKGROUND_EFFECT_DEFAULT);
    onAppIcon(APP_ICON_DEFAULT);
    onSelectChatBackground(null);
    onUiScale(Math.round(UI_SCALE_DEFAULT * 100));
    onChatWidth(CHAT_WIDTH_DEFAULT);
    onBaseFontSize(BASE_FONT_SIZE_DEFAULT);
    onUiFont(UI_FONT_DEFAULT);
    onTerminalFontSize(TERMINAL_FONT_SIZE_DEFAULT);
    onTerminalFontFamily("");
    onCollapsedProjectRailMode(COLLAPSED_PROJECT_RAIL_MODE_DEFAULT);
  }, [
    onSelectChatBackground,
    onChatBackgroundEmptyOpacity,
    onChatBackgroundSessionOpacity,
    onChatBackgroundScope,
    onDiffPalette,
    onNewThreadBackgroundEffect,
    onAppIcon,
    onAccentColor,
    onShowExcludedFiles,
    onComposerFrost,
    onThemePreference,
    onTint,
    onDarkLightness,
    onUiScale,
    onChatWidth,
    onBaseFontSize,
    onUiFont,
    onTerminalFontSize,
    onTerminalFontFamily,
    onCollapsedProjectRailMode,
  ]);

  return {
    themePreference,
    accentColor,
    themeHue,
    themeSaturation,
    themeDarkLightness,
    appIcon,
    showExcludedFiles,
    composerFrost,
    chatBackgroundPath,
    chatBackgroundEmptyOpacity,
    chatBackgroundSessionOpacity,
    chatBackgroundScope,
    diffPalette,
    newThreadBackgroundEffect,
    chatBackgroundBusy,
    chatBackgroundError,
    uiScale,
    chatWidth,
    baseFontSize,
    uiFont,
    terminalFontSize,
    terminalFontFamily,
    collapsedProjectRailMode,
    onThemePreference,
    onAccentColor,
    onTint,
    onDarkLightness,
    onShowExcludedFiles,
    onComposerFrost,
    importedWallpaper,
    onSelectChatBackground,
    onChooseChatBackground,
    onClearChatBackground,
    onChatBackgroundEmptyOpacity,
    onChatBackgroundSessionOpacity,
    onChatBackgroundScope,
    onDiffPalette,
    onNewThreadBackgroundEffect,
    onAppIcon,
    onUiScale,
    onChatWidth,
    onBaseFontSize,
    onUiFont,
    onTerminalFontSize,
    onTerminalFontFamily,
    onCollapsedProjectRailMode,
    restoreDefaults,
  };
}

export type AppearanceSettings = ReturnType<typeof useAppearanceSettings>;
