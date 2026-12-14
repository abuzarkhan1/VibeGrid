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

// Settings opens on one page; mounting every panel's module made the first
// open pay for Browser Vault, MCP, skills and worktrees together. Each page
// now loads when its section is chosen.
const ConnectionsSettings = lazySurface(async () => {
  const module = await import("../../connections/ui/ConnectionsSettings");
  return { default: module.ConnectionsSettings };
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

/** Warms every settings page; the synchronous render tests await this. */
export function preloadSettingsPages(): Promise<unknown> {
  return Promise.all([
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
  ]);
}

/**
 * The `data-setting-id` Settings should reveal when it opens: one of the ids in
 * `SETTINGS_INDEX`. Inbox integrations pass their provider id.
 */
export type SettingsAnchor = string;

type Props = {
  section: SettingsSectionId;
  /** Card to scroll to; the General page is too long to land at the top. */
  anchor?: SettingsAnchor | null;
  /** Project to focus when opening notification settings from a quick action. */
  notificationProjectPath?: string | null;
  /** Changes for each quick action, including repeated requests for one project. */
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
  /**
   * The inset layout's title bar slot. When given, the breadcrumb and actions
   * render there in place of the tabs and the page drops its own header row;
   * `null` means the slot hasn't mounted yet, so neither shows for a frame.
   */
  saveStatus?: ReactNode;
  headerHost?: HTMLElement | null;
  onClose: () => void;
  /** Lets search jump to a setting that lives on another page. */
  onSelectSection?: (section: SettingsSectionId) => void;
  onOpenSession: (sessionId: string) => void;
  onArchiveSession: (sessionId: string, archived: boolean) => void;
  onDeleteSession: (sessionId: string) => void;
  onRestoreProject?: (path: string) => void;
  onDeleteProject?: (path: string) => void;
  onOpenWhatsNew: (version: string) => void;
  /** Opens the app-wide feedback dialog from the About group. */
  onOpenFeedback: () => void;
  /** Replays the first-run feature tour from the About group. */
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

  useEffect(() => setRevealed(anchor), [anchor, notificationSettingsRequest]);

  useEffect(() => {
    const panel = settingsFocus.current;
    if (!revealed || !panel) return;
    const targetId = settingDomId(revealed);
    let timer: number | undefined;
    const revealTarget = () => {
      const target = panel.ownerDocument.getElementById(targetId);
      if (!target || !panel.contains(target)) return;
      observer.disconnect();
      // Project quick actions focus their project card after discovery.
      if (!(revealed === "project-notifications" && notificationProjectPath)) {
        target.scrollIntoView?.({ block: "center" });
      }
      timer = window.setTimeout(() => setRevealed(null), 1800);
    };
    const observer = new MutationObserver(revealTarget);
    observer.observe(panel, { childList: true, subtree: true });
    revealTarget();
    return () => {
      observer.disconnect();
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
    // Let dialogs and other Settings controls handle Escape first.
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The breadcrumb and page actions, in the page's own header row or the
  // inset title bar. There the bar already sits 6px past the rail, and the
  // card ends 6px short of the window, so the padding keeps both ends 10px
  // inside the card's edges.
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
            className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
          >
            <RotateCcw className="size-3.5" strokeWidth={1.75} />
            Restore defaults
          </button>
        ) : null}
        <SettingsSearch inputRef={searchFocus} onReveal={onReveal} />
      </div>
    </>
  );

  // One page per section. A record, not a branch chain: adding a section to
  // SETTINGS_SECTIONS without giving it a page now fails to compile. Skills is
  // the exception — it owns a full-height layout above this switch instead of
  // scrolling inside it.
  const pages: Record<Exclude<SettingsSectionId, "skills">, ReactNode> = {
    general: (
      <GeneralPage
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
        onReplayTour={onReplayTour}
      />
    ),
    connections: (
      <div className="flex flex-col gap-10">
        <ConnectionsSettings />
      </div>
    ),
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
          <div className="flex h-full min-w-0 flex-1 items-center">
            {settingsHeader}
          </div>,
          headerHost,
        )
      ) : (
        <div
          className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {settingsHeader}
          {IS_MAC ? null : <WindowControls />}
        </div>
      )}

      {saveStatus ? <div className="flex justify-end px-4">{saveStatus}</div> : null}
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
            ref={lockOverscroll}
            className="@container/settings min-h-0 flex-1 overflow-y-auto overscroll-none"
          >
            <div className="mx-auto w-full max-w-5xl px-5 py-6 pb-16 @min-[560px]/settings:px-10 @min-[560px]/settings:py-10">
              <PageHeader
                title={settingsSectionLabel(section)}
                description={settingsSectionDescription(section)}
              />
              {pages[section]}
            </div>
          </div>
        </RevealedSetting.Provider>
      )}
    </div>
  );
}

/** Jumps to any setting by name, including ones on another page. */
function SettingsSearch({
  inputRef,
  onReveal,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onReveal: (section: SettingsSectionId, settingId: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const results = useMemo(() => searchSettings(query), [query]);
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
      <label className="flex h-7 w-48 items-center gap-2 rounded-md border border-content/10 bg-content/3 px-2 text-content-muted focus-within:border-accent/50">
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
                <span className="shrink-0 text-[11px] text-content/40">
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

/** Theme-aware dropdown for a Settings row: a trigger button opening a Popover listbox. Used instead of a native select, whose option popup is OS-rendered and unreadable in dark mode on Windows/Linux. */
