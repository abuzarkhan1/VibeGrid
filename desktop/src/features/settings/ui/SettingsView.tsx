import {
  createPortal,
} from "react-dom";
import {
  RotateCcw,
  Search,
  X,
} from "../../../shared/ui/icons";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  Popover,
} from "../../../shared/ui/Popover";
import { WindowControls } from "../../../app/shell/WindowControls";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { useDialogFocusScope } from "../../../shared/hooks/useDialogFocusScope";
import {
  IS_MAC,
} from "../../../platform/tauri/platform";
import { lazySurface } from "../../../shared/ui/lazySurface";

const ConnectionsSettings = lazySurface(async () => {
  const module = await import("../../connections/ui/ConnectionsSettings");
  return { default: module.ConnectionsSettings };
});
const MobileSettings = lazySurface(async () => {
  const module = await import("../../mobile/MobileSettings");
  return { default: module.MobileSettings };
});
const McpSettings = lazySurface(async () => {
  const module = await import("./McpSettings");
  return { default: module.McpSettings };
});
const BrowserVaultPage = lazySurface(async () => {
  const module = await import("./BrowserVaultPage");
  return { default: module.BrowserVaultPage };
});
const UsagePage = lazySurface(async () => {
  const module = await import("./UsagePage");
  return { default: module.UsagePage };
});
const SkillsPage = lazySurface(async () => {
  const module = await import("../../skills/ui/SkillsPage");
  return { default: module.SkillsPage };
});
const WorktreesPage = lazySurface(async () => {
  const module = await import("../../source-control/ui/WorktreesPage");
  return { default: module.WorktreesPage };
});
const ProfilePage = lazySurface(async () => {
  const module = await import("../../profile/ui/ProfilePage");
  return { default: module.ProfilePage };
});
const GeneralPage = lazySurface(async () => {
  const module = await import("./pages/general");
  return { default: module.GeneralPage };
});
const ChatPage = lazySurface(async () => {
  const module = await import("./pages/chat");
  return { default: module.ChatPage };
});
const InboxPage = lazySurface(async () => {
  const module = await import("./pages/integrations");
  return { default: module.InboxPage };
});
const AppearancePage = lazySurface(async () => {
  const module = await import("./pages/appearance");
  return { default: module.AppearancePage };
});
const KeybindingsPage = lazySurface(async () => {
  const module = await import("./pages/keybindings");
  return { default: module.KeybindingsPage };
});
const ProvidersPage = lazySurface(async () => {
  const module = await import("./pages/providers");
  return { default: module.ProvidersPage };
});
const AccountsPage = lazySurface(async () => {
  const module = await import("./pages/accounts");
  return { default: module.AccountsPage };
});
const ArchivePage = lazySurface(async () => {
  const module = await import("./pages/archive");
  return { default: module.ArchivePage };
});
const HooksPage = lazySurface(async () => {
  const module = await import("../../hooks/ui/HooksPage");
  return { default: module.HooksPage };
});
const HeadlessOrchestrationSettings = lazySurface(async () => {
  const module = await import(
    "../../orchestration/ui/HeadlessOrchestrationSettings"
  );
  return { default: module.HeadlessOrchestrationSettings };
});
const TeammatesSettingsPage = lazySurface(async () => {
  const module = await import("../../teammates/ui/TeammatesSettingsPage");
  return { default: module.TeammatesSettingsPage };
});

import { type RecentProject } from "../../projects/model/recents";
import { SessionSummary } from "../../sessions/data/sessionStore";
import {
  searchSettings,
  settingsSectionDescription,
  settingsSectionLabel,
  type CollapsedProjectRailMode,
  type SettingsSearchResult,
  type SettingsSectionId,
} from "../model/settings";
import {
  PageHeader,
  RevealedSetting,
  settingDomId,
} from "./settingsPrimitives";
import {
  removeWorktree,
  type RemoveWorktree,
} from "../../source-control/model/worktrees";
import { Session } from "../../sessions/model/session";
import { useAppearanceSettings } from "../model/appearanceSettings";
import { resolveColorScheme } from "../model/appearance";
import { useActiveTheme } from "../../themes/library";

export function preloadSettingsPages(): Promise<unknown> {
  return Promise.all([
    ProfilePage.preload(),
    GeneralPage.preload(),
    ChatPage.preload(),
    InboxPage.preload(),
    AppearancePage.preload(),
    KeybindingsPage.preload(),
    ProvidersPage.preload(),
    AccountsPage.preload(),
    ArchivePage.preload(),
    HooksPage.preload(),
    HeadlessOrchestrationSettings.preload(),
    UsagePage.preload(),
    SkillsPage.preload(),
    WorktreesPage.preload(),
    McpSettings.preload(),
    BrowserVaultPage.preload(),
    ConnectionsSettings.preload(),
    TeammatesSettingsPage.preload(),
  ]);
}

export type SettingsAnchor = string;

type Props = {
  section: SettingsSectionId;
  anchor?: SettingsAnchor | null;
  notificationProjectPath?: string | null;
  notificationSettingsRequest?: number;
  recents?: RecentProject[];
  cwd: string;
  sessions: SessionSummary[];
  liveSessions?: Session[];
  onRemoveWorktree?: RemoveWorktree;
  onCheckWorktreeRemoval?: RemoveWorktree;
  onDeleteWorktreeSessions?: (
    sessionIds: readonly string[],
  ) => Promise<boolean>;
  besideRail?: boolean;
  saveStatus?: ReactNode;
  headerHost?: HTMLElement | null;
  onClose: () => void;
  onSelectSection?: (section: SettingsSectionId) => void;
  onOpenSession: (sessionId: string) => void;
  onArchiveSession: (sessionId: string, archived: boolean) => void;
  onDeleteSession: (sessionId: string) => void;
  onRestoreProject?: (path: string) => void;
  onDeleteProject?: (path: string) => void;
  onOpenWhatsNew: (version: string) => void;
  onOpenFeedback: () => void;
  onReplayTour?: () => void;
  collapsedProjectRailMode?: CollapsedProjectRailMode;
  onCollapsedProjectRailModeChange?: (mode: CollapsedProjectRailMode) => void;
};

export function SettingsView({
  section,
  anchor = null,
  notificationProjectPath = null,
  notificationSettingsRequest = 0,
  recents,
  cwd,
  sessions,
  liveSessions,
  onRemoveWorktree = removeWorktree,
  onCheckWorktreeRemoval,
  onDeleteWorktreeSessions,
  besideRail = false,
  saveStatus,
  headerHost,
  onClose,
  onSelectSection,
  onOpenSession,
  onArchiveSession,
  onDeleteSession,
  onRestoreProject,
  onDeleteProject,
  onOpenWhatsNew,
  onOpenFeedback,
  onReplayTour,
  collapsedProjectRailMode,
  onCollapsedProjectRailModeChange,
}: Props) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const searchFocus = useRef<HTMLInputElement>(null);
  const settingsFocus = useDialogFocusScope<HTMLDivElement>({
    initialFocus: searchFocus,
    autoFocus: !(anchor === "project-notifications" && notificationProjectPath),
    trap: true,
    inert: true,
  });
  const [revealed, setRevealed] = useState<string | null>(anchor);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const appearance = useAppearanceSettings(
    collapsedProjectRailMode,
    onCollapsedProjectRailModeChange,
  );
  const customTheme = useActiveTheme();
  const hiddenSettings = useMemo(() => {
    const hidden = new Set<string>();
    if (customTheme) {
      hidden.add("accent-color");
      hidden.add("hue");
      hidden.add("saturation");
      hidden.add("dark-lightness");
    }
    if (
      appearance.themePreference === "glass" ||
      resolveColorScheme(appearance.themePreference) === "light"
    ) {
      hidden.add("field-density");
    }
    return hidden;
  }, [customTheme, appearance.themePreference]);

  useEffect(() => setRevealed(anchor), [anchor, notificationSettingsRequest]);

  useEffect(() => {
    const panel = settingsFocus.current;
    if (!revealed || !panel) return;
    const targetId = settingDomId(revealed);
    let timer: number | undefined;
    let guard: number | undefined;
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(guard);
    };
    const revealTarget = () => {
      const target = panel.ownerDocument.getElementById(targetId);
      if (!target || !panel.contains(target)) return;
      stop();
      if (!(revealed === "project-notifications" && notificationProjectPath)) {
        target.scrollIntoView?.({ block: "center" });
      }
      timer = window.setTimeout(() => setRevealed(null), 1800);
    };
    const observer = new MutationObserver(revealTarget);
    observer.observe(panel, { childList: true, subtree: true });
    guard = window.setTimeout(() => {
      observer.disconnect();
      setRevealed(null);
    }, 1500);
    revealTarget();
    return () => {
      observer.disconnect();
      window.clearTimeout(guard);
      window.clearTimeout(timer);
    };
  }, [revealed, section, notificationProjectPath, notificationSettingsRequest, settingsFocus]);

  const onReveal = useCallback(
    (next: SettingsSectionId, settingId: string | null) => {
      if (next !== section) onSelectSection?.(next);
      setRevealed(settingId);
    },
    [onSelectSection, section],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const inTitleBar = headerHost !== undefined;
  const settingsHeader = (
    <>
      <div
        className={`flex min-w-0 flex-1 items-center gap-2 text-[13px] ${
          inTitleBar ? "pr-3 pl-1" : "px-3"
        }`}
      >
        <span className="shrink-0 text-content-muted">Settings</span>
        <span aria-hidden className="shrink-0 text-content/25">
          /
        </span>
        <span className="min-w-0 truncate text-content">
          {settingsSectionLabel(section)}
        </span>
      </div>
      <div
        className={`flex shrink-0 items-center gap-1.5 ${
          inTitleBar ? "pr-4" : "pr-2"
        }`}
        data-tauri-drag-region="false"
      >
        {section === "appearance" ? (
          <button
            type="button"
            onClick={appearance.restoreDefaults}
            aria-label="Restore defaults"
            title="Restore defaults"
            className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
          >
            <RotateCcw className="size-3.5" strokeWidth={1.75} />
            <span className="@max-[540px]/settings-header:hidden">Restore defaults</span>
          </button>
        ) : null}
        <SettingsSearch
          inputRef={searchFocus}
          hiddenSettings={hiddenSettings}
          onReveal={onReveal}
        />
      </div>
    </>
  );

  const pages: Record<Exclude<SettingsSectionId, "skills">, ReactNode> = {
    profile: <ProfilePage />,
    general: (
      <GeneralPage
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
        onReplayTour={onReplayTour}
      />
    ),
    connections: <ConnectionsSettings />,
    mobile: <MobileSettings />,
    appearance: <AppearancePage appearance={appearance} />,
    chat: <ChatPage />,
    keybindings: <KeybindingsPage />,
    mcp: <McpSettings cwd={cwd} recents={recents} />,
    providers: <ProvidersPage cwd={cwd} recents={recents} />,
    accounts: <AccountsPage />,
    usage: <UsagePage />,
    worktrees: (
      <WorktreesPage
        cwd={cwd}
        recents={recents}
        liveSessions={liveSessions}
        onRemove={onRemoveWorktree}
        onCheckRemove={onCheckWorktreeRemoval}
        onDeleteSessions={onDeleteWorktreeSessions}
      />
    ),
    inbox: (
      <InboxPage
        cwd={cwd}
        recents={recents}
        notificationProjectPath={notificationProjectPath}
        notificationSettingsRequest={notificationSettingsRequest}
      />
    ),
    hooks: <HooksPage cwd={cwd} />,
    headless: <HeadlessOrchestrationSettings cwd={cwd} />,
    browser: <BrowserVaultPage />,
    crew: <TeammatesSettingsPage recents={recents ?? []} cwd={cwd} autoLoadThemes />,
    archive: (
      <ArchivePage
        cwd={cwd}
        sessions={sessions}
        onOpenSession={onOpenSession}
        onArchiveSession={onArchiveSession}
        onDeleteSession={onDeleteSession}
        onRestoreProject={onRestoreProject}
        onDeleteProject={onDeleteProject}
      />
    ),
  };

  return (
    <div
      ref={settingsFocus}
      role="region"
      tabIndex={-1}
      aria-label="Settings"
      data-app-settings
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {headerHost !== undefined ? (
        headerHost &&
        createPortal(
          <div className="@container/settings-header flex h-full min-w-0 flex-1 items-center">
            {settingsHeader}
          </div>,
          headerHost,
        )
      ) : (
        <div
          className="@container/settings-header flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {settingsHeader}
          {IS_MAC ? null : <WindowControls />}
        </div>
      )}

      <div className="settings-save-status flex h-7 shrink-0 justify-end px-4">
        {saveStatus}
      </div>
      {section === "skills" ? (
        <SkillsPage
          key={cwd}
          cwd={cwd}
          header={
            <PageHeader
              title={settingsSectionLabel(section)}
              description={settingsSectionDescription(section)}
            />
          }
        />
      ) : (
        <RevealedSetting.Provider value={revealed}>
          <div
            key={section}
            ref={lockOverscroll}
            data-settings-scroll
            className="@container/settings min-h-0 flex-1 overflow-y-auto overscroll-none"
          >
            <div className="settings-page settings-page-enter">
              {section === "profile" ? null : (
                <PageHeader
                  title={settingsSectionLabel(section)}
                  description={settingsSectionDescription(section)}
                />
              )}
              {pages[section]}
            </div>
          </div>
        </RevealedSetting.Provider>
      )}
    </div>
  );
}

function SettingsSearch({
  inputRef,
  hiddenSettings,
  onReveal,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  hiddenSettings: ReadonlySet<string>;
  onReveal: (section: SettingsSectionId, settingId: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const results = useMemo(
    () =>
      searchSettings(query).filter(
        (result) => !result.settingId || !hiddenSettings.has(result.settingId),
      ),
    [query, hiddenSettings],
  );
  const open = query.trim().length > 0;

  useEffect(() => setActive(0), [query]);

  const go = (result: SettingsSearchResult | undefined) => {
    if (!result) return;
    onReveal(result.section, result.settingId);
    setQuery("");
    inputRef.current?.blur();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(results.length - 1, index + 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      go(results[active]);
    }
  };

  return (
    <div ref={root} className="relative shrink-0">
      <label className="flex h-7 w-48 @max-[440px]/settings-header:w-36 items-center gap-2 rounded-md border border-content/10 bg-content/3 px-2 text-content-muted focus-within:border-accent/50">
        <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
        <input
          ref={inputRef}
          role="combobox"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search settings"
          aria-label="Search settings"
          aria-expanded={open}
          aria-controls={listId}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear settings search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            className="grid size-4 shrink-0 place-items-center rounded text-content/45 hover:text-content"
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        ) : null}
      </label>
      {open ? (
        <Popover
          anchor={root}
          side="bottom"
          align="end"
          width={300}
          maxHeight={320}
          onDismiss={(reason) => {
            setQuery("");
            if (reason === "escape") inputRef.current?.focus();
          }}
          id={listId}
          role="listbox"
          aria-label="Settings search results"
          className="overflow-y-auto overscroll-contain p-1"
        >
          {results.length === 0 ? (
            <p className="px-2 py-1.5 text-[12px] text-content-muted">
              No matching settings
            </p>
          ) : (
            results.map((result, index) => (
              <button
                key={`${result.section}:${result.settingId ?? "*"}`}
                type="button"
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(result)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] ${
                  index === active
                    ? "bg-selection text-content"
                    : "text-content hover:bg-content/5"
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{result.label}</span>
                <span className="shrink-0 text-[11px] text-content-muted">
                  {result.settingId ? result.sectionLabel : "Page"}
                </span>
              </button>
            ))
          )}
        </Popover>
      ) : null}
    </div>
  );
}

// EXTERNAL(Windows/Linux): Native <select> option popups are OS-rendered and unreadable in dark
// mode on Windows and Linux, requiring a custom Popover-based listbox instead.
