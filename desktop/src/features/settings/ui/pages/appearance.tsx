import {
  defaultStyle,
  updateWorkspaceStyle,
  useWorkspaceSaveError,
  useWorkspaceStyle,
} from "../../model/workspaceStyle";
import type { AppearanceSettings as AppearanceSettingsValue } from "../../model/appearanceSettings";
import { ImagePlus, Loader } from "../../../../shared/ui/icons";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ColorPickerPopover,
  ColorSwatchRow,
} from "../../../../shared/ui/ColorPickerPopover";
import { Popover } from "../../../../shared/ui/Popover";
import { gradientBackground, homeGradients } from "../../model/homeGradients";
import { presetWallpaper, wallpapers } from "../../model/wallpapers";
import { Segmented } from "../../../../shared/ui/Segmented";
import { GradientBlurBackground } from "../GradientBlurBackground";
import { useColorScheme } from "../../../../shared/hooks/useColorScheme";
import {
  ACCENT_COLOR_DEFAULT,
  CHAT_BACKGROUND_OPACITY_MAX,
  CHAT_BACKGROUND_OPACITY_MIN,
  chatBackgroundSrc,
  THEME_DARK_LIGHTNESS_MAX,
  THEME_DARK_LIGHTNESS_MIN,
  THEME_HUE_MAX,
  THEME_HUE_MIN,
  THEME_SATURATION_MAX,
  THEME_SATURATION_MIN,
  NEW_THREAD_BACKGROUND_EFFECTS,
  NEW_THREAD_BACKGROUND_EFFECT_LABELS,
  NEW_THREAD_BACKGROUND_EFFECT_DESCRIPTIONS,
} from "../../model/appearance";
import { APP_ICONS, type AppIcon } from "../../model/appIcon";
import { UI_SCALE_PERCENTS } from "../../model/uiScale";
import {
  BASE_FONT_SIZE_MAX,
  BASE_FONT_SIZE_MIN,
  TERMINAL_FONT_FAMILY_MAX,
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
} from "../../model/typography";
import {
  saveNestAgentCreatedThreads,
  useNestAgentCreatedThreads,
} from "../../model/displayPrefs";
import {
  CUSTOM_STATUSLINE_MAX,
  formatCustomStatusline,
  saveCustomStatusline,
  STATUSLINE_PRESETS,
  STATUSLINE_TOKENS,
  useCustomStatusline,
} from "../../model/statusline";
import { IS_MAC } from "../../../../platform/tauri/platform";
import { SIGNATURE_ID } from "../../../themes/signature/definition";
import { MyThemes } from "../../../themes/ThemeLibrary";
import { useActiveTheme } from "../../../themes/library";
import { Group, Row, Toggle } from "../settingsPrimitives";
import { Select } from "../settingsSelect";

type AppearanceSettings = AppearanceSettingsValue;

export function AppearancePage({
  appearance,
}: {
  appearance: AppearanceSettings;
}) {
  const customTheme = useActiveTheme();
  const style = useWorkspaceStyle();
  const saveError = useWorkspaceSaveError();
  const lightScheme = useColorScheme() === "light";
  const glassTheme = appearance.themePreference === "glass";
  const intensity = glassTheme ? "wallpaper" : lightScheme ? "lightGradientIntensity" : "gradientIntensity";
  const intensityLabel = glassTheme ? "Wallpaper intensity" : "Gradient intensity";
  const nestAgentCreatedThreads = useNestAgentCreatedThreads();

  return (
    <>
      {saveError && (
        <p
          role="alert"
          className="mt-4 flex items-center gap-2 text-ui-sm text-danger-fg"
        >
          Workspace preferences couldn’t be saved.
          <button
            type="button"
            className="underline"
            onClick={() => updateWorkspaceStyle({})}
          >
            Retry
          </button>
        </p>
      )}
      <Group title="Theme">
        <Row id="theme" label="Theme">
          <Segmented
            label="Theme"
            className="theme-options"
            preview={(theme) => (
              <span className="theme-mini" data-preview={theme} aria-hidden>
                <span />
              </span>
            )}
            value={appearance.themePreference}
            options={[
              { value: "system", label: "System" },
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "glass", label: "Glass" },
            ]}
            onChange={appearance.onThemePreference}
          />
        </Row>
        {(glassTheme || (!customTheme && !appearance.chatBackgroundPath)) && (
          <Row label={intensityLabel}>
            <Slider
              label={intensityLabel}
              min={0}
              max={100}
              value={style[intensity]}
              display={style[intensity] + "%"}
              onChange={(wallpaper) =>
                updateWorkspaceStyle({ [intensity]: wallpaper })
              }
            />
          </Row>
        )}
        {glassTheme && (
          <Row label="Sidebar opacity">
            <Slider
              label="Sidebar opacity"
              min={40}
              max={100}
              value={style.glassOpacity}
              display={style.glassOpacity + "%"}
              onChange={(glassOpacity) =>
                updateWorkspaceStyle({ glassOpacity })
              }
            />
          </Row>
        )}
        {!customTheme && (
          <Row id="accent-color" label="Accent color" description={glassTheme ? "Choose Auto to match the wallpaper, or pick a color." : undefined}>
            <AccentColorPicker
              adaptive={glassTheme}
              value={appearance.accentColor}
              onChange={appearance.onAccentColor}
            />
          </Row>
        )}
        <Row id="diff-colors" label="Diff colors">
          <Segmented
            label="Diff colors"
            value={appearance.diffPalette}
            options={[
              { value: "default", label: "Default" },
              { value: "colorblind", label: "Colorblind" },
              { value: "high-contrast", label: "High contrast" },
            ]}
            onChange={appearance.onDiffPalette}
          />
        </Row>
      </Group>

      {customTheme?.id !== SIGNATURE_ID && (!lightScheme || customTheme) && <ChatBackgroundCard appearance={appearance} />}

      <MyThemes />

      <Group
        title="Workspace"
        action={
          <button
            type="button"
            className="text-ui-sm text-content-muted hover:text-content"
            aria-label="Reset workspace appearance"
            onClick={() => updateWorkspaceStyle(defaultStyle)}
          >
            Reset
          </button>
        }
      >
        <Row id="ui-density" label="Density">
          <Segmented
            label="Density"
            value={style.density}
            options={[
              { value: "compact", label: "Compact" },
              { value: "standard", label: "Standard" },
              { value: "roomy", label: "Roomy" },
            ]}
            onChange={(density) => updateWorkspaceStyle({ density })}
          />
        </Row>
        <Row
          id="ui-contrast"
          label="Contrast"
          description="Strengthen secondary text and dividers."
        >
          <Slider
            label="Contrast"
            min={0}
            max={100}
            value={style.contrast}
            display={style.contrast + "%"}
            onChange={(contrast) => updateWorkspaceStyle({ contrast })}
          />
        </Row>
        <Row
          id="ui-motion"
          label="Motion"
          description="Reduce transitions and pause decorative movement."
        >
          <Segmented
            label="Motion"
            value={style.motion}
            options={[
              { value: "system", label: "System" },
              { value: "reduced", label: "Reduced" },
            ]}
            onChange={(motion) => updateWorkspaceStyle({ motion })}
          />
        </Row>
        {customTheme?.id === SIGNATURE_ID && (
          <>
            <Row label="Reduce transparency">
              <Toggle label="Reduce transparency" on={!!style.signatureOpaque}
                onChange={(signatureOpaque) => updateWorkspaceStyle({ signatureOpaque })} />
            </Row>
            <Row label="Send and recording sounds" description="Uses the app sound and volume settings.">
              <Toggle label="Send and recording sounds" on={!!style.signatureAudio}
                onChange={(signatureAudio) => updateWorkspaceStyle({ signatureAudio })} />
            </Row>
            {IS_MAC && <Row label="Trackpad feedback" description="On supported trackpads when sending or recording.">
              <Toggle label="Trackpad feedback" on={!!style.signatureHaptics}
                onChange={(signatureHaptics) => updateWorkspaceStyle({ signatureHaptics })} />
            </Row>}
          </>
        )}
        {!glassTheme && (
          <Row
            label="Grid texture"
            description="Show a subtle grid behind new chats."
          >
            <Toggle
              label="Grid texture"
              on={style.texture}
              onChange={(texture) => updateWorkspaceStyle({ texture })}
            />
          </Row>
        )}
        {!glassTheme && !lightScheme && (
          <Row
            id="field-density"
            label="Field density"
            description="How much of the ASCII field carries ink behind new chats."
          >
            <Slider
              label="Field density"
              min={0}
              max={100}
              value={style.fieldDensity}
              display={style.fieldDensity + "%"}
              onChange={(fieldDensity) =>
                updateWorkspaceStyle({ fieldDensity })
              }
            />
          </Row>
        )}
      </Group>

      <Group title="App icon">
        <Row id="app-icon" label="App icon">
          <AppIconPicker
            value={appearance.appIcon}
            onChange={appearance.onAppIcon}
          />
        </Row>
      </Group>

      {!customTheme && (
        <Group title="Color">
          <Row id="hue" label="Hue">
            <Slider
              label="Hue"
              value={appearance.themeHue}
              display={`${appearance.themeHue}°`}
              min={THEME_HUE_MIN}
              max={THEME_HUE_MAX}
              onChange={(value) =>
                appearance.onTint(value, appearance.themeSaturation)
              }
            />
          </Row>
          <Row id="saturation" label="Saturation">
            <Slider
              label="Saturation"
              value={appearance.themeSaturation}
              display={`${appearance.themeSaturation}%`}
              min={THEME_SATURATION_MIN}
              max={THEME_SATURATION_MAX}
              onChange={(value) =>
                appearance.onTint(appearance.themeHue, value)
              }
            />
          </Row>
          <Row
            id="dark-lightness"
            label="Dark-mode lightness"
            description={
              glassTheme
                ? "Use Wallpaper intensity to adjust Liquid Glass. This slider only affects Dark mode."
                : lightScheme
                  ? "This only affects dark mode. Your dark-mode value is preserved."
                  : "Base brightness of the dark theme. Lower values are darker; zero is true black."
            }
          >
            <Slider
              label="Dark-mode lightness"
              value={appearance.themeDarkLightness}
              display={`${appearance.themeDarkLightness}%`}
              min={THEME_DARK_LIGHTNESS_MIN}
              max={THEME_DARK_LIGHTNESS_MAX}
              onChange={appearance.onDarkLightness}
              disabled={lightScheme || glassTheme}
            />
          </Row>
        </Group>
      )}

      <Group title="Layout">
        <Row id="collapsed-project-rail" label="Collapsed project rail">
          <Segmented
            label="Collapsed project rail"
            value={appearance.collapsedProjectRailMode}
            options={[
              { value: "compact", label: "Icon rail" },
              { value: "hidden", label: "Hidden" },
            ]}
            onChange={appearance.onCollapsedProjectRailMode}
          />
        </Row>
        <Row id="interface-scale" label="Interface scale">
          <Select
            label="Interface scale"
            value={String(Math.round(appearance.uiScale * 100))}
            options={UI_SCALE_PERCENTS.map((percent) => ({
              value: String(percent),
              label: `${percent}%`,
            }))}
            onChange={(value) => appearance.onUiScale(Number(value))}
          />
        </Row>
        <Row id="chat-width" label="Chat width">
          <Segmented
            label="Chat width"
            value={appearance.chatWidth}
            options={[
              { value: "standard", label: "Standard" },
              { value: "wide", label: "Wide" },
              { value: "full", label: "Full" },
            ]}
            onChange={appearance.onChatWidth}
          />
        </Row>
        <Row id="base-font-size" label="Base font size">
          <Slider
            label="Base font size"
            value={appearance.baseFontSize}
            display={`${appearance.baseFontSize}px`}
            min={BASE_FONT_SIZE_MIN}
            max={BASE_FONT_SIZE_MAX}
            onChange={appearance.onBaseFontSize}
          />
        </Row>
        <Row id="system-ui-font" label="System UI font">
          <Toggle
            label="System UI font"
            on={appearance.uiFont === "system"}
            onChange={(on) => appearance.onUiFont(on ? "system" : "geist")}
          />
        </Row>
        <Row
          id="composer-frost"
          label="Frost and 3D mascot"
          description="Turn off to animate the composer border with your accent color."
        >
          <Toggle
            label="Frost and 3D mascot"
            on={appearance.composerFrost}
            onChange={appearance.onComposerFrost}
          />
        </Row>
        <Row
          id="show-excluded-files"
          label="Show excluded files"
          description="Include files ignored by Git in the explorer."
        >
          <Toggle
            label="Show excluded files"
            on={appearance.showExcludedFiles}
            onChange={appearance.onShowExcludedFiles}
          />
        </Row>
        <Row
          id="nest-agent-created-threads"
          label="Nest agent-created threads"
          description="Group agent-created sessions under their parent. Pinned sessions stay separate."
        >
          <Toggle
            label="Nest agent-created threads"
            on={nestAgentCreatedThreads}
            onChange={saveNestAgentCreatedThreads}
          />
        </Row>
        <CustomStatuslineRow />
      </Group>

      <Group title="Terminal">
        <Row id="terminal-font-size" label="Terminal font size">
          <Slider
            label="Terminal font size"
            value={appearance.terminalFontSize}
            display={`${appearance.terminalFontSize}px`}
            min={TERMINAL_FONT_SIZE_MIN}
            max={TERMINAL_FONT_SIZE_MAX}
            onChange={appearance.onTerminalFontSize}
          />
        </Row>
        <Row
          id="terminal-font-family"
          label="Terminal font family"
          description="Leave empty to use the bundled Nerd Font."
        >
          <TerminalFontFamilyField
            value={appearance.terminalFontFamily}
            onSave={appearance.onTerminalFontFamily}
          />
        </Row>
      </Group>
    </>
  );
}

function CustomStatuslineRow() {
  const saved = useCustomStatusline();
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);

  const preview = draft.trim()
    ? formatCustomStatusline(draft, {
        harness: "claude",
        model: "claude-sonnet-4-5",
        branch: "main",
        cwd: "~/project",
        runtimeMode: "auto",
        context: { used: 42_000, window: 200_000 },
        blocks: [
          {
            id: "sample",
            role: "user",
            text: "hi",
            turnMetrics: {
              inputTokens: 1200,
              outputTokens: 340,
              reportedCostUsd: 0.014,
            },
          },
        ],
      })
    : "";

  const commit = (next: string) => {
    const trimmed = next.trim();
    const persisted = saveCustomStatusline(trimmed);
    setDraft(persisted);
  };

  return (
    <Row
      id="custom-statusline"
      label="Custom statusline"
      description="Optional template rendered in the bottom footer (or use /statusline). Tokens: {provider}, {model}, {branch}, {project}, {context}, {turns}, {tokens}, {cost}, {mode}."
    >
      <div className="flex w-72 max-w-full flex-col items-end gap-1.5">
        <input
          type="text"
          aria-label="Custom statusline template"
          value={draft}
          maxLength={CUSTOM_STATUSLINE_MAX}
          placeholder="Off (e.g. {provider} · {model} · {branch})"
          spellCheck={false}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onBlur={() => commit(draft)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit(draft);
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              setDraft(saved);
              saveCustomStatusline(saved);
              event.currentTarget.blur();
            }
          }}
          className="h-8 w-full rounded-md border border-content/10 bg-content/[0.04] px-2 font-mono text-[11px] text-content outline-none placeholder:font-sans placeholder:text-content-muted focus:border-content/20"
        />
        <div className="flex flex-wrap justify-end gap-1">
          {STATUSLINE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setDraft(preset.template);
                saveCustomStatusline(preset.template);
              }}
              className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                draft.trim() === preset.template
                  ? "border-content/30 bg-content/12 text-content"
                  : "border-content/10 text-content-muted hover:bg-content/8 hover:text-content"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {preview ? (
          <div
            data-statusline-preview
            title={STATUSLINE_TOKENS.join(" ")}
            className="max-w-full truncate font-mono text-[10px] text-content-muted"
          >
            Preview: {preview}
          </div>
        ) : null}
      </div>
    </Row>
  );
}

function TerminalFontFamilyField({
  value,
  onSave,
}: {
  value: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const save = () => {
    if (draft !== value) onSave(draft);
  };

  return (
    <input
      type="text"
      aria-label="Terminal font family"
      value={draft}
      maxLength={TERMINAL_FONT_FAMILY_MAX}
      placeholder="Bundled Nerd Font stack"
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      className="h-8 w-64 max-w-full rounded-md border border-content/10 bg-content/[0.04] px-2 font-mono text-[11px] text-content outline-none placeholder:font-sans placeholder:text-content-muted focus:border-content/20"
    />
  );
}

function ChatBackgroundCard({
  appearance,
}: {
  appearance: AppearanceSettings;
}) {
  const src = chatBackgroundSrc(appearance.chatBackgroundPath);
  const hasImage = Boolean(appearance.chatBackgroundPath && src);
  const emptyVisibility = Math.round(
    appearance.chatBackgroundEmptyOpacity * 100,
  );
  const sessionVisibility = Math.round(
    appearance.chatBackgroundSessionOpacity * 100,
  );
  const busy = appearance.chatBackgroundBusy;
  const imported = appearance.importedWallpaper;
  const { darkGradient, gradientIntensity } = useWorkspaceStyle();
  const custom = useActiveTheme();
  const solid = !custom && appearance.themePreference !== "glass";
  const dark = useColorScheme() === "dark" && solid;
  const activeGradient = homeGradients.find(({ id }) => id === darkGradient)!;
  const glass = !custom && appearance.themePreference === "glass";
  const selected = appearance.chatBackgroundPath ?? (glass ? wallpapers[0].path : dark && gradientIntensity ? darkGradient : null);
  const choices = [
    ...(glass ? [] : [{ path: null, name: "None", src: null }]),
    ...(dark
      ? homeGradients.map(({ id, name }) => ({ path: id, name, src: null }))
      : []),
    ...(dark ? [presetWallpaper(appearance.chatBackgroundPath)].filter((item) => item !== undefined) : wallpapers),
    ...(imported
      ? [
          {
            path: imported,
            name: "Imported wallpaper",
            src: chatBackgroundSrc(imported),
          },
        ]
      : []),
  ];
  const tile =
    "relative flex aspect-[8/5] min-h-9 min-w-0 items-center justify-center overflow-hidden rounded-lg border text-ui-sm text-content-muted outline-offset-2 focus-visible:outline-2 focus-visible:outline-content motion-safe:transition disabled:opacity-50";

  return (
    <Group
      id="chat-background"
      title={glass ? "Glass wallpaper" : "Chat background"}
      description={glass ? "Text and Auto accent adapt to the image." : solid && !hasImage
        ? selected ? `${activeGradient.name} · Home only` : "No home background"
        : "Images stay on this device."}
    >
      <div className="border-b border-stroke p-4">
        <div
          role="group"
          aria-label="Wallpapers"
          className={glass ? "glass-wallpaper-picker" : `grid grid-cols-3 gap-2.5 @min-[290px]/setting:grid-cols-4 ${choices.length === 8 ? "@min-[590px]/setting:grid-cols-9" : choices.length === 7 ? "@min-[540px]/setting:grid-cols-8" : "@min-[480px]/setting:grid-cols-7"}`}
        >
          {choices.map(({ name, src, path }) => {
            const gradient = dark && homeGradients.find(({ id }) => id === path);
            return (
              <button
                key={path ?? "none"}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={selected === path}
                disabled={busy}
                onClick={() => {
                  if (dark && (gradient || path === null)) {
                    updateWorkspaceStyle({
                      darkGradient: gradient ? gradient.id : darkGradient,
                      gradientIntensity: gradient ? gradientIntensity || defaultStyle.gradientIntensity : 0,
                    });
                  }
                  appearance.onSelectChatBackground(gradient || (glass && path === wallpapers[0].path) ? null : path);
                }}
                className={`${tile} group bg-background-base border-stroke hover:border-content/50 aria-pressed:ring-2 aria-pressed:ring-accent aria-pressed:ring-offset-2 aria-pressed:ring-offset-background-base`}
              >
                {glass && <span className="glass-wallpaper-name">{name}</span>}
                {gradient ? (
                  <span aria-hidden className="absolute inset-0" style={{ background: gradientBackground(gradient.id) }} />
                ) : src ? (
                  <img
                    alt=""
                    draggable={false}
                    src={src}
                    className="size-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"
                  />
                ) : (
                  name
                )}
              </button>
            );
          })}
          <button
            type="button"
            aria-label="Import wallpaper"
            title={imported ? "Replace imported wallpaper" : "Import wallpaper"}
            onClick={() => void appearance.onChooseChatBackground()}
            disabled={busy}
            aria-busy={busy}
            className={`${tile} border-dashed border-content/45 bg-transparent hover:border-accent hover:text-accent`}
          >
            {glass && <span>Import</span>}
            {busy ? (
              <Loader className="size-4 animate-spin" aria-hidden />
            ) : (
              <ImagePlus className="size-4" aria-hidden />
            )}
          </button>
        </div>
        {imported && (
          <button
            type="button"
            disabled={busy}
            className="mt-3 text-ui-sm text-content-muted hover:text-state-danger"
            onClick={() => void appearance.onClearChatBackground()}
          >
            Remove imported wallpaper
          </button>
        )}
        {appearance.chatBackgroundError && (
          <p role="alert" className="mt-2 text-ui-sm text-state-danger">
            {appearance.chatBackgroundError}
          </p>
        )}
      </div>
      {(!solid || hasImage) && (
        <Row label="Keep the background in chats">
          <Toggle
            label="Keep the background in chats"
            on={appearance.chatBackgroundScope === "all"}
            onChange={(on) =>
              appearance.onChatBackgroundScope(on ? "all" : "empty")
            }
          />
        </Row>
      )}
      {hasImage ? (
        <details className="border-t border-stroke">
          <summary className="cursor-pointer px-3 py-3 text-ui-sm text-content-muted hover:text-content">
            Preview and effects
          </summary>
          <div
            className={`relative h-36 ${appearance.newThreadBackgroundEffect === "gradient-blur" ? "bg-background-base" : ""}`}
          >
            {appearance.newThreadBackgroundEffect === "gradient-blur" ? (
              <GradientBlurBackground
                className="gradient-blur-preview absolute inset-0"
                style={{ opacity: appearance.chatBackgroundEmptyOpacity }}
              />
            ) : (
              <div
                aria-hidden
                className="size-full bg-cover bg-center bg-no-repeat"
                style={{
                  backgroundImage: "var(--chat-background-image)",
                  opacity: appearance.chatBackgroundEmptyOpacity,
                }}
              />
            )}
            <span className="pointer-events-none absolute bottom-2 left-2 text-[11px] text-content-muted">
              Empty chat preview at {emptyVisibility}%
            </span>
          </div>
          <Row
            label="Background effect"
            description={
              NEW_THREAD_BACKGROUND_EFFECT_DESCRIPTIONS[
                appearance.newThreadBackgroundEffect
              ]
            }
          >
            <Segmented
              label="Background effect"
              value={appearance.newThreadBackgroundEffect}
              options={NEW_THREAD_BACKGROUND_EFFECTS.filter((effect) => !glass || effect !== "ascii").map((effect) => ({
                value: effect,
                label: NEW_THREAD_BACKGROUND_EFFECT_LABELS[effect],
              }))}
              onChange={appearance.onNewThreadBackgroundEffect}
              optionIdPrefix="new-thread-background-effect"
            />
          </Row>
          <Row label="Empty chat visibility">
            <Slider
              label="Empty chat background visibility"
              value={emptyVisibility}
              display={`${emptyVisibility}%`}
              min={Math.round(CHAT_BACKGROUND_OPACITY_MIN * 100)}
              max={100}
              onChange={appearance.onChatBackgroundEmptyOpacity}
            />
          </Row>
          {appearance.chatBackgroundScope === "all" && (
            <Row label="Session visibility">
              <Slider
                label="Session background visibility"
                value={sessionVisibility}
                display={`${sessionVisibility}%`}
                min={Math.round(CHAT_BACKGROUND_OPACITY_MIN * 100)}
                max={Math.round(CHAT_BACKGROUND_OPACITY_MAX * 100)}
                onChange={appearance.onChatBackgroundSessionOpacity}
              />
            </Row>
          )}
        </details>
      ) : null}
    </Group>
  );
}

function Slider({
  label,
  value,
  display,
  min,
  max,
  step = 1,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className={`flex w-56 max-w-full items-center gap-3 ${disabled ? "opacity-40" : ""}`}
    >
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-label={label}
        disabled={disabled}
        className="surface-opacity-slider min-w-0 flex-1 disabled:cursor-not-allowed"
        style={{ "--fill": (value - min) / (max - min) } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="w-10 shrink-0 text-right text-[12px] text-content tabular-nums">
        {display}
      </span>
    </div>
  );
}

const ACCENT_COLOR_PRESETS = [
  "#4da3f5",
  "#8b5cf6",
  "#ec4899",
  "#ef4444",
  "#f59e0b",
  "#10b981",
] as const;

function AppIconPicker({
  value,
  onChange,
}: {
  value: AppIcon;
  onChange: (value: AppIcon) => void;
}) {
  return (
    <div
      className="flex items-center gap-1.5"
      role="group"
      aria-label="App icon"
    >
      {APP_ICONS.map((icon) => {
        const selected = icon.id === value;
        return (
          <button
            key={icon.id}
            type="button"
            data-app-icon={icon.id}
            title={icon.label}
            aria-label={icon.label}
            aria-pressed={selected}
            onClick={() => onChange(icon.id)}
            className={`grid size-12 place-items-center rounded-[14px] border-2 p-[3px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              selected
                ? "border-content"
                : "border-transparent hover:border-content/25"
            }`}
          >
            <img
              src={icon.src}
              alt=""
              draggable={false}
              className="size-10 object-contain"
            />
          </button>
        );
      })}
    </div>
  );
}

function AccentColorPicker({
  value,
  onChange,
  adaptive,
}: {
  adaptive: boolean;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const colorIndex = value
    ? ACCENT_COLOR_PRESETS.indexOf(
        value as (typeof ACCENT_COLOR_PRESETS)[number],
      )
    : -1;
  const presetIndex = value == null ? 0 : colorIndex >= 0 ? colorIndex + 1 : -1;

  return (
    <div ref={root} className="w-48">
      <ColorSwatchRow
        colors={[adaptive ? "var(--glass-auto)" : "var(--color-content)", ...ACCENT_COLOR_PRESETS]}
        labels={[adaptive ? "Auto" : "Default", "Blue", "Violet", "Pink", "Red", "Orange", "Green"]}
        colorIndex={presetIndex >= 0 ? presetIndex : undefined}
        customColor={presetIndex < 0 ? (value ?? undefined) : undefined}
        customPickerOpen={open}
        onPickIndex={(index) => {
          setOpen(false);
          onChange(
            index === 0
              ? ACCENT_COLOR_DEFAULT
              : (ACCENT_COLOR_PRESETS[index - 1] ?? ACCENT_COLOR_PRESETS[0]),
          );
        }}
        onToggleCustom={() => setOpen((current) => !current)}
      />
      {open ? (
        <Popover
          anchor={root}
          side="bottom"
          align="end"
          width={248}
          onDismiss={() => setOpen(false)}
          className="px-2 pb-2"
        >
          <ColorPickerPopover
            value={value ?? ACCENT_COLOR_PRESETS[0]}
            onChange={onChange}
          />
        </Popover>
      ) : null}
    </div>
  );
}
