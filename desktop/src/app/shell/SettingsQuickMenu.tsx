import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { MOD } from "../../platform/tauri/platform";
import type { SettingsSectionId } from "../../features/settings/model/settings";
import { selectTheme } from "../../features/settings/model/selectTheme";
import { loadThemePreference, THEME_PREFERENCE_CHANGE_EVENT, type ThemePreference } from "../../features/settings/model/appearance";
import { Bot, Check, ChevronRight, Internet, Keyboard, Palette, RefreshCw, Settings, type IconComponent } from "../../shared/ui/icons";
import { LAYER } from "../../shared/lib/layers";
import { downloadPercent, updateKind } from "../model/updateProgress";
import { runUpdateFlow, showUpdateDialog, useUpdater, type UpdaterSnapshot } from "../model/updater";
import { Popover } from "../../shared/ui/Popover";

type Props = {
  compact?: boolean;
  onOpenSettings?: () => void;
  onSelectSection?: (section: SettingsSectionId) => void;
};

type QuickLink = { label: string; section: SettingsSectionId; icon: IconComponent };
const QUICK_LINKS: QuickLink[] = [
  { label: "Keyboard shortcuts", section: "keybindings", icon: Keyboard },
  { label: "Providers", section: "providers", icon: Bot },
  { label: "Connections", section: "connections", icon: Internet },
];
const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "glass", label: "Liquid Glass" },
];
const ITEM = "flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px] text-content hover:bg-selection focus-visible:bg-selection focus-visible:outline-none";

export function updateMenuItem(snapshot: UpdaterSnapshot): {
  label: string;
  detail?: string;
  attention: boolean;
} {
  const { availableVersion, currentVersion, phase } = snapshot;
  switch (updateKind(snapshot)) {
    case "available":
      return { label: `Update to ${availableVersion}`, attention: true };
    case "ready":
      return { label: "Restart to update", detail: availableVersion, attention: true };
    case "downloading": {
      const percent = downloadPercent(snapshot);
      return {
        label: "Downloading update",
        detail: percent == null ? undefined : `${percent}%`,
        attention: false,
      };
    }
    case "installing":
      return { label: "Installing update", attention: false };
    case "restarting":
      return { label: "Restarting", attention: false };
    case "failed":
      return { label: "Update needs attention", detail: availableVersion, attention: true };
    default:
      if (phase === "checking") return { label: "Checking for updates…", attention: false };
      return {
        label: "Check for updates",
        detail:
          phase === "current"
            ? "Up to date"
            : currentVersion === "…"
              ? undefined
              : currentVersion,
        attention: false,
      };
  }
}

export function SettingsQuickMenu({ compact = false, onOpenSettings, onSelectSection }: Props) {
  const [open, setOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(loadThemePreference);
  const { snapshot } = useUpdater();
  const update = updateMenuItem(snapshot);
  const trigger = useRef<HTMLButtonElement>(null);
  const appearanceTrigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const owner = useId();
  const cancelClose = () => { if (closeTimer.current) clearTimeout(closeTimer.current); closeTimer.current = undefined; };
  const scheduleClose = () => { cancelClose(); closeTimer.current = setTimeout(() => setAppearanceOpen(false), 200); };
  useEffect(() => () => cancelClose(), []);
  useEffect(() => {
    const sync = () => setTheme(loadThemePreference());
    window.addEventListener(THEME_PREFERENCE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(THEME_PREFERENCE_CHANGE_EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);
  const closeAll = () => { cancelClose(); setAppearanceOpen(false); setOpen(false); };
  const select = (section?: SettingsSectionId) => {
    closeAll();
    if (section) onSelectSection?.(section);
    onOpenSettings?.();
  };
  const openUpdate = () => {
    closeAll();
    if (updateKind(snapshot)) showUpdateDialog();
    else void runUpdateFlow(true);
  };
  const chooseTheme = (value: ThemePreference) => {
    selectTheme(value);
    setTheme(value);
    closeAll();
    trigger.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" && document.activeElement === appearanceTrigger.current) {
      event.preventDefault();
      cancelClose();
      setAppearanceOpen(true);
      requestAnimationFrame(() => submenu.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus());
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1) % items.length
      : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  const onSubmenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setAppearanceOpen(false);
      appearanceTrigger.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(submenu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]') ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  };
  return (
    <>
      <button ref={trigger} type="button" disabled={!onOpenSettings}
        aria-label={compact ? `Settings (${MOD},)` : `Settings ${MOD},`} aria-haspopup="menu" aria-expanded={open}
        onClick={() => { if (open) closeAll(); else { setTheme(loadThemePreference()); setOpen(true); } }}
        className={compact
          ? `grid size-8 shrink-0 place-items-center rounded-md ${open ? "bg-selection text-content" : "text-content-muted hover:bg-content/10 hover:text-content"}`
          : `relative flex h-8 w-full items-center gap-2 rounded-md px-2 text-left ${open ? "bg-selection text-content" : "text-content-muted hover:bg-content/10 hover:text-content"} disabled:opacity-40`}>
        <Settings className="size-4 shrink-0 opacity-70" strokeWidth={1.75} />
        {!compact ? <><span className="min-w-0 flex-1 truncate text-sm font-medium leading-tight">Settings</span><span aria-hidden className="shrink-0 text-[11px] text-content-muted">{MOD},</span></> : null}
      </button>
      {open ? <>
        <Popover anchor={trigger} side={compact ? "right" : "top"} align={compact ? "end" : "start"}
          gap={8} width={244} autoFocus role="menu" aria-label="Settings and shortcuts" ref={menu}
          data-settings-menu={owner} ignore={`[data-settings-menu="${owner}"]`}
          onMouseEnter={cancelClose} onMouseLeave={() => { if (appearanceOpen) scheduleClose(); }}
          onKeyDown={onKeyDown} onDismiss={(reason) => { closeAll(); if (reason === "escape") trigger.current?.focus(); }} className="p-1.5">
          <button type="button" role="menuitem" onClick={() => select()} onMouseEnter={() => setAppearanceOpen(false)} className={ITEM}>
            <Settings className="size-4 shrink-0 text-content-muted" strokeWidth={1.75} />
            <span className="min-w-0 flex-1 font-medium">All settings</span><span className="text-[11px] text-content-muted">{MOD},</span>
          </button>
          {onSelectSection ? <>
            <div role="separator" className="my-1.5 h-px bg-border" />
            <button ref={appearanceTrigger} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={appearanceOpen}
              onMouseEnter={() => { cancelClose(); setAppearanceOpen(true); }}
              onClick={() => { cancelClose(); setAppearanceOpen(true); requestAnimationFrame(() => submenu.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus()); }} className={ITEM}>
              <Palette className="size-4 shrink-0 text-content-muted" strokeWidth={1.75} />
              <span className="min-w-0 flex-1 truncate">Appearance</span><ChevronRight className="size-3.5 text-content-muted" strokeWidth={1.75} />
            </button>
            {QUICK_LINKS.map(({ label, section, icon: Icon }) => (
              <button key={section} type="button" role="menuitem" onMouseEnter={() => setAppearanceOpen(false)} onClick={() => select(section)} className={ITEM}>
                <Icon className="size-4 shrink-0 text-content-muted" strokeWidth={1.75} /><span className="min-w-0 flex-1 truncate">{label}</span>
              </button>
            ))}
          </> : null}
          <div role="separator" className="my-1.5 h-px bg-border" />
          <button type="button" role="menuitem" data-update-attention={update.attention || undefined}
            onMouseEnter={() => setAppearanceOpen(false)} onClick={openUpdate} className={ITEM}>
            <span className="relative grid size-4 shrink-0 place-items-center">
              <RefreshCw className={`size-4 ${update.attention ? "text-content" : "text-content-muted"} ${snapshot.phase === "checking" ? "animate-spin motion-reduce:animate-none" : ""}`} strokeWidth={1.75} />
              {update.attention ? <span aria-hidden className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-accent" /> : null}
            </span>
            <span className={`min-w-0 flex-1 truncate ${update.attention ? "font-medium" : ""}`}>{update.label}</span>
            {update.detail ? <span className="shrink-0 text-[11px] tabular-nums text-content-muted">{update.detail}</span> : null}
          </button>
        </Popover>
        {appearanceOpen ? <Popover anchor={appearanceTrigger} side="right" align="start" gap={4} width={196} layer={LAYER.submenu}
          role="menu" aria-label="Appearance" ref={submenu} data-settings-menu={owner} ignore={`[data-settings-menu="${owner}"]`}
          onMouseEnter={cancelClose} onMouseLeave={scheduleClose} onKeyDown={onSubmenuKeyDown}
          onDismiss={(reason) => { setAppearanceOpen(false); if (reason === "escape") appearanceTrigger.current?.focus(); }} className="p-1.5">
          {THEMES.map(({ value, label }) => <button key={value} type="button" role="menuitemradio" aria-checked={theme === value}
            onClick={() => chooseTheme(value)} className={ITEM}><span className="min-w-0 flex-1">{label}</span>
            {theme === value ? <Check aria-hidden className="size-4 shrink-0 text-content" strokeWidth={1.75} /> : null}</button>)}
          <div role="separator" className="my-1.5 h-px bg-border" />
          <button type="button" role="menuitem" onClick={() => select("appearance")} className={ITEM}>Appearance settings…</button>
        </Popover> : null}
      </> : null}
    </>
  );
}
