import { useShortcutLabel, withShortcut } from "../../features/settings/model/useShortcutLabel";
import {
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  DashboardSquare,
  PanelLeft,
  Settings,
  StickyNote,
  Terminal,
  X,
} from "../../shared/ui/icons";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { basename } from "../../platform/tauri/fs";
import { looksLikeProject } from "../../features/projects/model/recents";
import type { HarnessId } from "../../features/sessions/model/session";
import { CwdPicker } from "../../features/projects/ui/CwdPicker";
import { useLockOverscroll } from "../../shared/hooks/useLockOverscroll";
import {
  useAnimatedReorder,
  type ReorderExternalDrop,
} from "../../shared/hooks/useAnimatedReorder";
import { useTabCloseMotion } from "../../features/workspace/hooks/useTabCloseMotion";
import { TabWidthMotion } from "./ClosingTab";
import { FileTypeIcon } from "../../features/files/ui/FileTypeIcon";
import { HarnessIcon } from "../../features/sessions/ui/HarnessIcon";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TerminalSpinner } from "../../features/sessions/ui/TerminalSpinner";
import { TabLabel } from "../../shared/ui/TabLabel";
import { WindowControls } from "./WindowControls";
import { VibeStatusDot } from "../../features/vibes/ui/VibeStatusDot";
import {
  VIBE_STATUS_LABEL,
  type VibeLook,
  type VibeState,
} from "../../features/vibes/model/vibe";
import { IS_MAC, IS_WIN, MOD, SHIFT } from "../../platform/tauri/platform";
import { useTrafficLightsVisible } from "../../platform/tauri/useTrafficLightsVisible";
import type { RecentProject } from "../../features/projects/model/recents";
import {
  ExplorerMenu,
  type ExplorerMenuItem,
} from "../../features/files/ui/ExplorerMenu";
import {
  paneDropFromPoint,
  setExternalPaneDrop,
  useExternalTitleTabDrop,
} from "../../features/workspace/model/paneDrop";
import type { PaneEdge } from "../../features/workspace/model/layout";
import { REMOTE_SPLIT_EXPLANATION } from "../../features/workspace/model/hostCompatibility";
import {
  settingsSectionLabel,
  type SettingsSectionId,
} from "../../features/settings/model/settings";
import {
  APP_VIEW_LABELS,
  type AppView,
} from "../../features/workspace/model/appViewTabs";
import { APP_VIEW_ICONS } from "./appViewIcons";

export type Tab = {
  id: string;
  appView?: AppView;
  mono?: { color: string; status: VibeState["status"] };
  project: string;
  title: string;
  more: string[];
  sessionCount: number;
  harnesses: HarnessId[];
  busyHarnesses: HarnessId[];
  doneHarnesses?: HarnessId[];
  files: string[];
  multiPane?: boolean;
  splitDisabled?: boolean;
  fileFocused?: boolean;
  blank?: boolean;
  groupId?: string;
  dirty?: boolean;
  terminal?: boolean;
  previewFileId?: string;
  fleetBadge?: string;
  fleetActive?: boolean;
};

export function systemWindowTitle(
  activeTab: Tab | undefined,
  cwd: string,
  settingsSection?: SettingsSectionId,
): string {
  if (settingsSection) {
    return `Settings — ${settingsSectionLabel(settingsSection)} — VibeGrid`;
  }
  const activeName = activeTab
    ? activeTab.appView
      ? APP_VIEW_LABELS[activeTab.appView]
      : activeTab.mono
        ? activeTab.title
        : activeTab.files[0]
          ? basename(activeTab.files[0])
          : activeTab.project
    : "";
  const project = cwd ? basename(cwd) : "";
  if (activeName && project && activeName !== project) {
    return `${activeName} — ${project} — VibeGrid`;
  }
  if (project) {
    return `${project} — VibeGrid`;
  }
  return "VibeGrid";
}

const PANE_DROP_PULL = 32;

type Props = {
  tabs: Tab[];
  activeId: string;
  cwd: string;
  settingsSection?: SettingsSectionId;
  mono?: { look: VibeLook; state: VibeState };
  onToggleMonoOverview?: () => void;
  monoOverviewOpen?: boolean;
  onOpenMonoSettings?: () => void;
  hideWindowControls?: boolean;
  projectRailOpen?: boolean;
  sessionSidebarOpen?: boolean;
  compactRail?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onToggleSidebar: () => void;
  onToggleSessionSidebar?: () => void;
  environmentOpen?: boolean;
  onToggleEnvironment?: () => void;
  onSelect: (id: string) => void;
  onNewTerminal?: () => void;
  onOpenSettings?: () => void;
  onOpenInbox?: () => void;
  onOpenNotes?: () => void;
  onClose: (id: string) => void;
  onCloseMany: (ids: string[], fallbackId: string) => void;
  onCloseAll?: (ids: string[]) => void;
  onArchiveTab?: (id: string) => void;
  onDeleteTab?: (id: string) => void;
  onKillFleet?: (id: string) => void;
  onReorder: (ids: string[], movedId?: string) => void;
  onPlaceOnPane?: (tabId: string, targetId: string, edge: PaneEdge) => void;
  onPinFile?: (fileId: string) => void;
  recents?: RecentProject[];
  onSelectProject?: (path: string) => void;
  onSplit?: (dir: "right" | "down") => void;
};

function sessionMeta(tab: Tab): string {
  if (tab.more.length === 1) return tab.more[0];
  if (tab.sessionCount > 1) return `${tab.sessionCount} sessions`;
  return "";
}

import { holdBrowserOverlay } from "../../shared/lib/browserOverlay";

export function tabCopy(tab: Tab): {
  headline: string;
  meta: string;
  tooltip: string;
} {
  if (tab.appView) {
    const headline = APP_VIEW_LABELS[tab.appView];
    return { headline, meta: "", tooltip: headline };
  }
  if (tab.mono) return { headline: tab.title, meta: "", tooltip: tab.title };
  const project = tab.project.trim() || "~";
  const conversation = tab.title.trim();
  const file = tab.files[0] ?? "";
  const sessions = sessionMeta(tab);
  const untitled = "New session";

  let headline: string;
  const metaParts: string[] = [];

  if (tab.multiPane) {
    if (tab.fileFocused && file) {
      headline = file;
      if (conversation) metaParts.push(conversation);
      else if (sessions) metaParts.push(sessions);
    } else if (conversation) {
      headline = conversation;
      if (file) metaParts.push(file);
      else if (sessions) metaParts.push(sessions);
    } else if (file) {
      headline = file;
      if (sessions) metaParts.push(sessions);
    } else {
      headline = untitled;
      if (sessions) metaParts.push(sessions);
    }
  } else {
    headline = conversation || file || untitled;
    if (sessions) metaParts.push(sessions);
  }

  const meta = metaParts.join(" · ");

  const tooltipParts = [project];
  if (conversation) tooltipParts.push(conversation);
  tooltipParts.push(...tab.more);
  if (tab.files.length > 0) tooltipParts.push(tab.files.join(", "));
  if (tab.dirty) tooltipParts.push("Unsaved changes");
  if (tab.fleetBadge) {
    tooltipParts.push(tab.fleetBadge);
    return {
      headline: tab.fleetBadge,
      meta: "",
      tooltip: tooltipParts.join(" · "),
    };
  }

  return { headline, meta, tooltip: tooltipParts.join(" · ") };
}

export function tabStripOverflow(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): { left: boolean; right: boolean } {
  const maxScroll = scrollWidth - clientWidth;
  if (maxScroll <= 1) return { left: false, right: false };
  return {
    left: scrollLeft > 1,
    right: scrollLeft < maxScroll - 1,
  };
}

export function titleTabClosable(tab: Tab, tabCount: number): boolean {
  return tabCount > 1 || !tab.blank;
}

export function titleTabsCanCloseAll(tabs: readonly Tab[]): boolean {
  return tabs.some((tab) => titleTabClosable(tab, tabs.length));
}

export type TitleTabContextAction = "others" | "right" | "left";

export function titleTabContextCloseIds(
  tabs: readonly Tab[],
  targetId: string,
  action: TitleTabContextAction,
): string[] {
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId);
  if (targetIndex < 0) return [];
  if (action === "left") {
    return tabs.slice(0, targetIndex).map((tab) => tab.id);
  }
  if (action === "right") {
    return tabs.slice(targetIndex + 1).map((tab) => tab.id);
  }
  return tabs.filter((tab) => tab.id !== targetId).map((tab) => tab.id);
}

function TabHarnesses({
  harnesses,
  busyHarnesses,
  doneHarnesses,
  dimmed,
}: {
  harnesses: HarnessId[];
  busyHarnesses: HarnessId[];
  doneHarnesses: HarnessId[];
  dimmed: boolean;
}) {
  const shown = harnesses.slice(0, 3);
  const extra = harnesses.length - shown.length;
  const opacity = dimmed ? "opacity-55" : "opacity-100";
  const busy = new Set(busyHarnesses);
  const done = new Set(doneHarnesses);

  return (
    <span className="flex shrink-0 items-center">
      {shown.map((harness, i) => {
        const status = busy.has(harness)
          ? "busy"
          : done.has(harness)
            ? "done"
            : "idle";
        return (
          <span
            key={harness}
            data-harness-status={status}
            className={`grid size-3.5 shrink-0 place-items-center ${
              status === "done" ? "opacity-100" : opacity
            } ${i > 0 ? "-ml-0.5" : ""}`}
          >
            {status === "busy" ? (
              <TerminalSpinner className="inline-block w-3.5 select-none text-center text-ui-xs leading-none text-state-working" />
            ) : status === "done" ? (
              <CheckCircle
                className="size-3.5 shrink-0 text-state-done"
                strokeWidth={2}
              />
            ) : (
              <HarnessIcon harness={harness} className="size-3.5 shrink-0" />
            )}
          </span>
        );
      })}
      {extra > 0 ? (
        <span
          className={`pl-0.5 text-ui-2xs leading-none ${dimmed ? "text-content-muted" : "text-content"}`}
        >
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

type SortableApi = ReturnType<typeof useAnimatedReorder>;

function TitleTabItem({
  tab,
  active,
  closable,
  canDrag,
  sortable,
  onSelect,
  onClose,
  onPinFile,
  onContextMenu,
  itemRef,
}: {
  tab: Tab;
  active: boolean;
  closable: boolean;
  canDrag: boolean;
  sortable: SortableApi;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onPinFile?: (fileId: string) => void;
  onContextMenu: (id: string, event: ReactMouseEvent<HTMLDivElement>) => void;
  itemRef?: (el: HTMLDivElement | null) => void;
}) {
  const { headline, meta, tooltip } = tabCopy(tab);
  const fileIcon = tab.files[0];
  const AppViewIcon = tab.appView ? APP_VIEW_ICONS[tab.appView] : null;
  const accessibleTooltip =
    (tab.doneHarnesses?.length ?? 0) > 0
      ? `${tooltip} · Response complete`
      : tooltip;

  return (
    <div
      ref={(el) => {
        sortable.setItemRef(tab.id, el);
        itemRef?.(el);
      }}
      className="reorder-item tab-motion group @container relative flex h-full cursor-default touch-none items-center self-stretch min-w-0 w-full"
      data-tauri-drag-region="false"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onContextMenu(tab.id, event);
      }}
      onMouseDownCapture={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button !== 1 || !closable) return;
        event.preventDefault();
        event.stopPropagation();
        onClose(tab.id);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) {
          return;
        }
        if (canDrag) sortable.onItemPointerDown(tab.id, event);
      }}
    >
      <button
        type="button"
        title={accessibleTooltip}
        aria-label={accessibleTooltip}
        data-tauri-drag-region="false"
        data-title-tab
        data-title-tab-active={active || undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => {
          if (sortable.consumeClick()) return;
          onSelect(tab.id);
        }}
        onDoubleClick={() => {
          if (tab.previewFileId) onPinFile?.(tab.previewFileId);
        }}
        className={`relative flex h-7 min-w-0 flex-1 cursor-default items-center gap-2 rounded-lg pl-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
          closable ? "pr-7" : "pr-2.5"
        } ${
          active ? "text-content" : "text-content-muted hover:text-content"
        }`}
      >
        {AppViewIcon ? (
          <AppViewIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
        ) : tab.mono ? (
          <VibeStatusDot
            status={tab.mono.status}
            color={tab.mono.color}
            className="size-3.5 shrink-0"
            dotClassName="size-2"
          />
        ) : tab.harnesses.length > 0 ? (
          <TabHarnesses
            harnesses={tab.harnesses}
            busyHarnesses={tab.busyHarnesses}
            doneHarnesses={tab.doneHarnesses ?? []}
            dimmed={!active}
          />
        ) : tab.terminal || !fileIcon ? (
          <Terminal
            className={`size-3.5 shrink-0 ${
              active ? "text-content" : "text-content/55"
            }`}
            strokeWidth={1.75}
          />
        ) : (
          <span className={!active ? "opacity-55" : undefined}>
            <FileTypeIcon name={fileIcon} isDir={false} size={14} />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col justify-center">
          <span className="flex min-w-0 items-center gap-1">
            <TabLabel
              className={`leading-tight tracking-[-0.01em] ${tab.previewFileId ? "italic" : ""} ${
                meta
                  ? "text-ui @min-[11rem]:text-ui-2xs"
                  : "text-ui"
              }`}
            >
              {headline}
            </TabLabel>
            {tab.dirty ? (
              <span
                className="size-1.5 shrink-0 rounded-full bg-content/70"
                title="Unsaved changes"
                aria-label="Unsaved changes"
              />
            ) : null}
          </span>
          {meta ? (
            <TabLabel className="hidden text-ui-2xs leading-tight text-content-muted @min-[11rem]:block">
              {meta}
            </TabLabel>
          ) : null}
        </span>
      </button>
      {closable ? (
        <button
          type="button"
          title="Close Tab"
          aria-label={`Close ${headline}`}
          data-no-drag
          data-tauri-drag-region="false"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onClose(tab.id);
          }}
          className="absolute right-1 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-md text-content/60 opacity-0 hover:bg-content/10 hover:text-content group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X className="size-3" strokeWidth={1.75} />
        </button>
      ) : null}
    </div>
  );
}

function TabStripChevron({
  side,
  onClick,
}: {
  side: "left" | "right";
  onClick: () => void;
}) {
  const label = side === "left" ? "Scroll tabs left" : "Scroll tabs right";
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-tauri-drag-region="false"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
      className={`absolute top-1/2 z-40 grid size-6 -translate-y-1/2 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content ${
        side === "left" ? "left-1" : "right-1"
      }`}
    >
      <Icon className="size-3.5" strokeWidth={1.75} />
    </button>
  );
}

function PaneGlyph({
  layout,
  open,
}: {
  layout: "columns" | "rows" | "top" | "right";
  open?: boolean;
}) {
  const split = layout === "columns" || layout === "rows";
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {split ? (
        <g transform={layout === "rows" ? "rotate(90 8 8)" : undefined}>
          <rect x="1.5" y="1.5" width="5" height="13" rx="1.7" />
          <rect x="9.5" y="1.5" width="5" height="13" rx="1.7" />
        </g>
      ) : (
        <g transform={layout === "right" ? "rotate(90 8 8)" : undefined}>
          <rect x="1.5" y="1.5" width="13" height="13" rx="3" />
          {open && (
            <path
              d="M2 5.5V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1.5Z"
              fill="currentColor"
              fillOpacity=".46"
              stroke="none"
            />
          )}
          <path d="M2 5.5h12" />
        </g>
      )}
    </svg>
  );
}

export function IconButton({
  label,
  title,
  active,
  accent,
  disabled,
  expanded,
  controls,
  sizeClass = "size-6",
  onClick,
  onOpenContextMenu,
  children,
}: {
  label: string;
  title?: string;
  active?: boolean;
  accent?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  sizeClass?: string;
  onClick?: () => void;
  onOpenContextMenu?: (x: number, y: number) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      aria-pressed={expanded === undefined ? active || accent : undefined}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-disabled={disabled}
      data-tauri-drag-region="false"
      onClick={() => {
        if (disabled) return;
        onClick?.();
      }}
      onContextMenu={
        onOpenContextMenu
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              event.currentTarget.focus();
              onOpenContextMenu(event.clientX, event.clientY);
            }
          : undefined
      }
      onKeyDown={
        onOpenContextMenu
          ? (event) => {
              if (
                event.key !== "ContextMenu" &&
                !(event.shiftKey && event.key === "F10")
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              event.currentTarget.focus();
              const rect = event.currentTarget.getBoundingClientRect();
              onOpenContextMenu(rect.left, rect.bottom);
            }
          : undefined
      }
      className={`grid ${sizeClass} place-items-center rounded-md ${
        disabled
          ? "text-content/60"
          : accent
            ? "text-accent hover:bg-content/6"
            : active
              ? "text-content hover:bg-content/6"
              : "text-content-muted hover:bg-content/6 hover:text-content"
      }`}
    >
      {children}
    </button>
  );
}

export function focusSessionSidebarToggle() {
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>("[data-session-sidebar-toggle] button")
      ?.focus();
  });
}

export function DevModeLabel() {
  if (!import.meta.env.DEV) return null;
  return (
    <span
      title="Development build"
      className="mr-1 min-w-0 truncate rounded-md bg-skill/15 px-1.5 py-0.5 text-ui-2xs font-medium tracking-wide text-skill"
    >
      Development
    </span>
  );
}

export function DevModeSlot() {
  return (
    <div className="flex min-w-0 flex-1 items-center justify-end">
      <DevModeLabel />
    </div>
  );
}

export function TabVisitNav({
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  onTogglePanel,
  panelActive = false,
  panelLabel = "Toggle Projects",
}: {
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onTogglePanel?: () => void;
  panelActive?: boolean;
  panelLabel?: string;
}) {
  const backShortcut = useShortcutLabel("Tab: Back", `${MOD}[`);
  const forwardShortcut = useShortcutLabel("Tab: Forward", `${MOD}]`);
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        label={withShortcut("Back", backShortcut)}
        disabled={!canGoBack}
        onClick={onGoBack}
      >
        <ChevronLeft className="size-3.5" strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label={withShortcut("Forward", forwardShortcut)}
        disabled={!canGoForward}
        onClick={onGoForward}
      >
        <ChevronRight className="size-3.5" strokeWidth={1.75} />
      </IconButton>
      {onTogglePanel ? (
        <IconButton
          label={panelLabel}
          active={panelActive}
          onClick={onTogglePanel}
        >
          <PanelLeft className="size-3.5" strokeWidth={1.75} />
        </IconButton>
      ) : null}
    </div>
  );
}

export function MonoViewActions({
  name,
  overviewOpen,
  onToggleOverview,
  onOpenSettings,
  className = "",
}: {
  name: string;
  overviewOpen: boolean;
  onToggleOverview?: () => void;
  onOpenSettings?: () => void;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-1 ${className}`}>
      {onToggleOverview ? (
        <button
          type="button"
          aria-pressed={overviewOpen}
          title={overviewOpen ? "Hide overview" : "Show overview"}
          data-tauri-drag-region="false"
          onClick={onToggleOverview}
          className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-ui-sm ${
            overviewOpen
              ? "bg-content/10 text-content"
              : "bg-content/5 text-content/70 hover:bg-content/8 hover:text-content"
          }`}
        >
          <DashboardSquare className="size-3.5" strokeWidth={1.75} />
          Overview
        </button>
      ) : null}
      {onOpenSettings ? (
        <IconButton label={`${name} settings`} onClick={onOpenSettings}>
          <Settings className="size-3.5" strokeWidth={1.75} />
        </IconButton>
      ) : null}
    </div>
  );
}

export function OverlayNav({
  onBack,
  onToggleSidebar,
}: {
  onBack?: () => void;
  onToggleSidebar?: () => void;
}) {
  const sidebarShortcut = useShortcutLabel("App: Toggle Sidebar", `${MOD}B`);
  const backShortcut = useShortcutLabel("Tab: Back", `${MOD}[`);
  if (!onBack && !onToggleSidebar) return null;
  return (
    <div className="flex shrink-0 items-center px-1.5">
      {onBack ? (
        <IconButton label={withShortcut("Back", backShortcut)} onClick={onBack}>
          <ChevronLeft className="size-3.5" strokeWidth={1.75} />
        </IconButton>
      ) : null}
      {onToggleSidebar ? (
        <IconButton
          label={withShortcut("Toggle Sidebar", sidebarShortcut)}
          onClick={onToggleSidebar}
        >
          <PanelLeft className="size-3.5" strokeWidth={1.75} />
        </IconButton>
      ) : null}
    </div>
  );
}

function TitleBarComponent({
  tabs,
  activeId,
  cwd,
  settingsSection,
  mono,
  onToggleMonoOverview,
  monoOverviewOpen = false,
  onOpenMonoSettings,
  hideWindowControls = false,
  projectRailOpen = true,
  sessionSidebarOpen = true,
  compactRail = false,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  onToggleSidebar,
  onToggleSessionSidebar,
  environmentOpen = false,
  onToggleEnvironment,
  onSelect,
  onNewTerminal,
  onOpenSettings,
  onOpenInbox,
  onOpenNotes,
  onClose,
  onCloseMany,
  onCloseAll,
  onArchiveTab,
  onDeleteTab,
  onKillFleet,
  onReorder,
  onPlaceOnPane,
  onPinFile,
  recents = [],
  onSelectProject,
  onSplit,
}: Props) {
  const trafficLightsVisible = useTrafficLightsVisible();
  const tabIds = tabs.map((tab) => tab.id);
  const { displayed, tabNodeRef, finishMotion } = useTabCloseMotion(tabs);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const paneDropArmed = useRef(false);
  const appTabIds = useRef(new Set<string>());
  appTabIds.current = new Set(
    tabs.filter((tab) => tab.appView || tab.mono).map((tab) => tab.id),
  );
  const paneDropDisabledIds = useRef(new Set<string>());
  paneDropDisabledIds.current = new Set(
    tabs.filter((tab) => tab.splitDisabled).map((tab) => tab.id),
  );
  const externalTabDrop = useMemo<
    ReorderExternalDrop<string> | undefined
  >(() => {
    const pulledBelowTabs = (event: PointerEvent) => {
      const bottom = tabStripRef.current?.getBoundingClientRect().bottom ?? 0;
      if (event.clientY <= bottom) paneDropArmed.current = false;
      else if (event.clientY >= bottom + PANE_DROP_PULL)
        paneDropArmed.current = true;
      return paneDropArmed.current;
    };
    return onPlaceOnPane
      ? {
          onMove: (tabId, event) => {
            if (
              appTabIds.current.has(tabId) ||
              paneDropDisabledIds.current.has(tabId)
            ) {
              setExternalPaneDrop(null);
              return false;
            }
            if (tabId === activeId || !pulledBelowTabs(event)) {
              setExternalPaneDrop(null);
              return false;
            }
            const over = paneDropFromPoint(event.clientX, event.clientY);
            setExternalPaneDrop({
              fromId: tabId,
              overId: over?.id ?? null,
              edge: over?.edge ?? "left",
            });
            return over != null;
          },
          onDrop: (tabId, event) => {
            if (
              appTabIds.current.has(tabId) ||
              paneDropDisabledIds.current.has(tabId)
            ) {
              return false;
            }
            if (tabId === activeId || !pulledBelowTabs(event)) return false;
            const over = paneDropFromPoint(event.clientX, event.clientY);
            if (!over) return false;
            onPlaceOnPane(tabId, over.id, over.edge);
            return true;
          },
          onEnd: () => {
            paneDropArmed.current = false;
            setExternalPaneDrop(null);
          },
        }
      : undefined;
  }, [activeId, onPlaceOnPane]);
  const sortable = useAnimatedReorder(tabIds, onReorder, "x", externalTabDrop);
  const paneToTabDrop = useExternalTitleTabDrop();
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const setTabStripRef = useCallback(
    (el: HTMLDivElement | null) => {
      tabStripRef.current = el;
      lockOverscroll(el);
    },
    [lockOverscroll],
  );
  const [tabOverflow, setTabOverflow] = useState({ left: false, right: false });
  const [tabMenu, setTabMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  // EXTERNAL(Tauri): Native child webviews render above DOM surfaces and cannot be z-ordered
  // with CSS, so overlapping DOM menus must hide the webview first.
  useEffect(() => {
    if (!tabMenu) return;
    return holdBrowserOverlay();
  }, [tabMenu]);
  const syncTabOverflow = useCallback(() => {
    const el = tabStripRef.current;
    const next = el
      ? tabStripOverflow(el.scrollLeft, el.clientWidth, el.scrollWidth)
      : { left: false, right: false };
    setTabOverflow((prev) =>
      prev.left === next.left && prev.right === next.right ? prev : next,
    );
  }, []);
  const scrollTabsBy = useCallback((direction: -1 | 1) => {
    const el = tabStripRef.current;
    if (!el) return;
    const tabWidth = el.querySelector("[data-title-tab]")?.clientWidth ?? 0;
    const amount = Math.max(el.clientWidth * 0.6, tabWidth);
    const reduced = document.documentElement.dataset.motion === "reduced" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: direction * amount, behavior: reduced ? "instant" : "smooth" });
  }, []);
  const activeTabRef = useRef<HTMLDivElement | null>(null);
  const canDrag = tabs.length > 1;

  useLayoutEffect(() => {
    if (sortable.draggingId) return;
    const frame = requestAnimationFrame(() =>
      activeTabRef.current?.scrollIntoView({
        inline: "nearest",
        block: "nearest",
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [activeId, sortable.draggingId]);

  useLayoutEffect(() => {
    const el = tabStripRef.current;
    if (!el) return;
    syncTabOverflow();
    el.addEventListener("scroll", syncTabOverflow, { passive: true });
    const ro = new ResizeObserver(syncTabOverflow);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", syncTabOverflow);
      ro.disconnect();
    };
  }, [syncTabOverflow]);

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(syncTabOverflow);
    return () => cancelAnimationFrame(frame);
  }, [activeId, syncTabOverflow, tabs, displayed.length]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeId),
    [activeId, tabs],
  );
  const splitDisabled = activeTab?.splitDisabled ?? true;
  const systemTitle = useMemo(
    () => systemWindowTitle(activeTab, cwd, settingsSection),
    [activeTab, cwd, settingsSection],
  );

  useEffect(() => {
    document.title = systemTitle;
    try {
      void getCurrentWindow().setTitle(systemTitle);
    } catch {}
  }, [systemTitle]);

  const contextTab = tabMenu
    ? tabs.find((tab) => tab.id === tabMenu.tabId)
    : undefined;
  const contextCloseIds = contextTab
    ? {
        others: titleTabContextCloseIds(tabs, contextTab.id, "others"),
        right: titleTabContextCloseIds(tabs, contextTab.id, "right"),
        left: titleTabContextCloseIds(tabs, contextTab.id, "left"),
      }
    : null;
  const panelShortcut = useShortcutLabel("App: Toggle Session Sidebar", `${MOD}${SHIFT}B`);
  const settingsShortcut = useShortcutLabel("App: Settings", `${MOD},`);
  const sidebarShortcut = useShortcutLabel("App: Toggle Sidebar", `${MOD}B`);
  const splitRightShortcut = useShortcutLabel("Pane: Split Right", `${MOD}D`);
  const splitDownShortcut = useShortcutLabel("Pane: Split Down", `${MOD}${SHIFT}D`);
  const closeAllShortcut = useShortcutLabel("Tab: Close All", `${MOD}${SHIFT}W`);
  const contextMenuItems: ExplorerMenuItem[] = contextTab
    ? [
        {
          kind: "item",
          id: "close",
          label: "Close Tab",
          disabled: !titleTabClosable(contextTab, tabs.length),
        },
        ...(contextTab.fleetActive && onKillFleet
          ? [
              {
                kind: "item" as const,
                id: "kill-fleet",
                label: "Kill Fleet",
                danger: true,
              },
            ]
          : []),
        ...((onSplit || contextTab.splitDisabled) &&
        contextTab.id === activeId &&
        contextTab.sessionCount > 0
          ? [
              { kind: "sep" as const },
              {
                kind: "item" as const,
                id: "split-right",
                label: "Split Pane Right",
                shortcut: splitRightShortcut,
                disabled: contextTab.splitDisabled,
                description: contextTab.splitDisabled
                  ? REMOTE_SPLIT_EXPLANATION
                  : undefined,
              },
              {
                kind: "item" as const,
                id: "split-down",
                label: "Split Pane Down",
                shortcut: splitDownShortcut,
                disabled: contextTab.splitDisabled,
                description: contextTab.splitDisabled
                  ? REMOTE_SPLIT_EXPLANATION
                  : undefined,
              },
            ]
          : []),
        { kind: "sep" },
        {
          kind: "item",
          id: "others",
          label: "Close Other Tabs",
          disabled: contextCloseIds?.others.length === 0,
        },
        {
          kind: "item",
          id: "right",
          label: "Close Tabs to the Right",
          disabled: contextCloseIds?.right.length === 0,
        },
        {
          kind: "item",
          id: "left",
          label: "Close Tabs to the Left",
          disabled: contextCloseIds?.left.length === 0,
        },
        ...(onCloseAll
          ? [
              {
                kind: "item" as const,
                id: "all",
                label: "Close All Tabs",
                shortcut: closeAllShortcut,
                disabled: !titleTabsCanCloseAll(tabs),
              },
            ]
          : []),
        ...(contextTab.sessionCount > 0 && (onArchiveTab || onDeleteTab)
          ? [
              { kind: "sep" as const },
              ...(onArchiveTab
                ? [
                    {
                      kind: "item" as const,
                      id: "archive",
                      label: "Archive",
                      description:
                        contextTab.sessionCount > 1
                          ? `All ${contextTab.sessionCount} conversations in this tab`
                          : undefined,
                    },
                  ]
                : []),
              ...(onDeleteTab
                ? [
                    {
                      kind: "item" as const,
                      id: "delete",
                      label: "Delete",
                      description:
                        contextTab.sessionCount > 1
                          ? `Permanently delete all ${contextTab.sessionCount} conversations in this tab`
                          : undefined,
                      danger: true,
                    },
                  ]
                : []),
            ]
          : []),
      ]
    : [];

  const onPickTabMenu = (id: string) => {
    if (!contextTab || !contextCloseIds) return;
    setTabMenu(null);
    if (id === "close") {
      onClose(contextTab.id);
      return;
    }
    if (id === "split-right") {
      onSplit?.("right");
      return;
    }
    if (id === "split-down") {
      onSplit?.("down");
      return;
    }
    if (id === "archive") {
      onArchiveTab?.(contextTab.id);
      return;
    }
    if (id === "delete") {
      onDeleteTab?.(contextTab.id);
      return;
    }
    if (id === "kill-fleet") {
      onKillFleet?.(contextTab.id);
      return;
    }
    if (id === "all") {
      onCloseAll?.(tabIds);
      return;
    }
    if (id === "others" || id === "right" || id === "left") {
      onCloseMany(contextCloseIds[id], contextTab.id);
    }
  };

  const railClosed = !projectRailOpen;
  const showCurrentProject = looksLikeProject(cwd);
  const projectless = !showCurrentProject;
  const showProjectButton =
    railClosed && Boolean(onSelectProject) && !showCurrentProject;
  const showTrailingActions =
    !mono &&
    projectless &&
    railClosed &&
    Boolean(onOpenInbox || onOpenNotes || onOpenSettings);
  const showWorkspaceControls = !mono && Boolean(onToggleSessionSidebar);
  const trailingControls =
    showTrailingActions ||
    showWorkspaceControls ||
    (mono && (onToggleMonoOverview || onOpenMonoSettings)) ||
    (!IS_MAC && !hideWindowControls) ? (
      <div
        data-titlebar-trailing
        className="flex h-full shrink-0 items-stretch"
      >
        {mono && (onToggleMonoOverview || onOpenMonoSettings) ? (
          <MonoViewActions
            name={mono.look.name}
            overviewOpen={monoOverviewOpen}
            onToggleOverview={onToggleMonoOverview}
            onOpenSettings={onOpenMonoSettings}
            className="px-3"
          />
        ) : null}
        {showTrailingActions ? (
          <div className="flex items-center gap-0.5 px-2">
            {projectless && railClosed && onOpenInbox ? (
              <IconButton label="PRs" onClick={onOpenInbox}>
                <APP_VIEW_ICONS.inbox className="size-3.5" strokeWidth={1.75} />
              </IconButton>
            ) : null}
            {projectless && railClosed && onOpenNotes ? (
              <IconButton label="Notes" onClick={onOpenNotes}>
                <StickyNote className="size-3.5" strokeWidth={1.75} />
              </IconButton>
            ) : null}
            {!projectRailOpen && !showCurrentProject && onOpenSettings ? (
              <IconButton label={withShortcut("Settings", settingsShortcut)} onClick={onOpenSettings}>
                <Settings className="size-3.5" strokeWidth={1.75} />
              </IconButton>
            ) : null}
          </div>
        ) : null}
        {showWorkspaceControls ? (
          <div
            className="titlebar-tools flex items-center gap-0.5 pr-2"
            role="group"
            aria-label="Workspace panels"
          >
            {onToggleEnvironment ? (
              <div data-environment-toggle className="flex items-center">
                <IconButton
                  label="Toggle Environment Panel"
                  expanded={!!environmentOpen}
                  sizeClass="size-7"
                  onClick={onToggleEnvironment}
                >
                  <PaneGlyph layout="top" open={environmentOpen} />
                </IconButton>
              </div>
            ) : null}
            <div data-session-sidebar-toggle className="flex items-center">
              <IconButton
                label={withShortcut("Toggle Session Sidebar", panelShortcut)}
                expanded={!!sessionSidebarOpen}
                controls="workspace-panel"
                sizeClass="size-7"
                onClick={onToggleSessionSidebar}
              >
                <PaneGlyph layout="right" open={sessionSidebarOpen} />
              </IconButton>
            </div>
          </div>
        ) : null}
        {!IS_MAC && !hideWindowControls ? <WindowControls /> : null}
      </div>
    ) : null;

  // EXTERNAL(Tauri): Tauri's data-tauri-drag-region attribute only treats direct target hits as
  // draggable unless set to "deep", while still automatically exempting interactive controls
  // like buttons, links, and inputs.
  return (
    <header
      data-workspace-titlebar
      className={`flex h-9 shrink-0 select-none items-stretch border-b border-stroke${
        compactRail && !mono ? " body-surface" : ""
      }`}
      data-tauri-drag-region="deep"
    >
      {compactRail ? (
        <div
          data-compact-title-nav
          className={`flex shrink-0 items-center ${
            trafficLightsVisible ? (mono ? "pl-[22px]" : "pl-[70px]") : "pl-1.5"
          }`}
        >
          <TabVisitNav
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onGoBack={onGoBack}
            onGoForward={onGoForward}
          />
        </div>
      ) : null}
      {projectless && railClosed && !compactRail ? (
        <>
          {trafficLightsVisible ? <div className="w-[78px] shrink-0" /> : null}
          <div className="flex shrink-0 items-center px-1.5">
            <IconButton
              label={withShortcut("Toggle Sidebar", sidebarShortcut)}
              onClick={onToggleSidebar}
            >
              <PanelLeft className="size-3.5" strokeWidth={1.75} />
            </IconButton>
          </div>
        </>
      ) : null}
      {showProjectButton && onSelectProject ? (
        <CwdPicker
          cwd={cwd}
          recents={recents}
          placement="below"
          onCwdChange={onSelectProject}
          onNewTerminal={onNewTerminal}
          buttonClassName="flex h-full min-w-0 max-w-64 shrink items-center gap-2 px-6 text-left text-ui font-medium leading-tight"
        >
          <span className="min-w-0 truncate text-content-muted">No project</span>
        </CwdPicker>
      ) : null}

      <div
        className={`flex min-w-0 flex-1 items-stretch${
          showProjectButton ? " border-l border-stroke" : ""
        }`}
      >
        {mono ? (
          <MonoTitle look={mono.look} state={mono.state} />
        ) : (
          <div
            className="relative h-full min-w-0 flex-1 overflow-hidden"
            onWheel={(event) => {
              const el = tabStripRef.current;
              if (!el || el.scrollWidth <= el.clientWidth) return;
              if (event.deltaX === 0 && event.deltaY !== 0) {
                el.scrollLeft += event.deltaY;
              }
            }}
          >
            {tabOverflow.left ? (
              <TabStripChevron side="left" onClick={() => scrollTabsBy(-1)} />
            ) : null}
            {tabOverflow.right ? (
              <TabStripChevron side="right" onClick={() => scrollTabsBy(1)} />
            ) : null}
            <div
              ref={setTabStripRef}
              data-title-tab-strip
              data-single={displayed.length === 1 || undefined}
              data-scroll-left={tabOverflow.left || undefined}
              data-scroll-right={tabOverflow.right || undefined}
              className="scrollbar-none flex h-full min-w-0 cursor-default items-center gap-0.5 overflow-x-auto overflow-y-hidden overscroll-none pl-1.5 pr-2.5"
            >
              {displayed.map((entry) => {
                const tab = entry.item;
                const shell = (
                  <div
                    ref={entry.closing ? undefined : tabNodeRef(tab.id)}
                    className={
                      entry.closing || entry.opening
                        ? "relative flex h-full w-full min-w-0 overflow-hidden items-center"
                        : "relative flex h-full w-[var(--tab-slot-width)] min-w-[var(--tab-min-width)] shrink cursor-default items-center"
                    }
                    data-title-tab-id={entry.closing ? undefined : tab.id}
                    data-tab-slot-id={entry.closing ? undefined : tab.id}
                    data-tauri-drag-region="false"
                  >
                    {!entry.closing && paneToTabDrop?.targetTabId === tab.id ? (
                      <span
                        data-pane-tab-drop-hint
                        className={`pointer-events-none absolute inset-y-1 z-50 w-0.5 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)] ${
                          paneToTabDrop.position === "before"
                            ? "left-0"
                            : "right-0"
                        }`}
                      />
                    ) : null}
                    <TitleTabItem
                      tab={tab}
                      active={!entry.closing && tab.id === activeId}
                      closable={
                        !entry.closing && titleTabClosable(tab, tabs.length)
                      }
                      canDrag={!entry.closing && canDrag}
                      sortable={sortable}
                      onSelect={onSelect}
                      onClose={onClose}
                      onPinFile={onPinFile}
                      onContextMenu={(tabId, event) =>
                        setTabMenu({
                          tabId,
                          x: event.clientX,
                          y: event.clientY,
                        })
                      }
                      itemRef={
                        !entry.closing && tab.id === activeId
                          ? (el) => {
                              activeTabRef.current = el;
                            }
                          : undefined
                      }
                    />
                  </div>
                );
                if (entry.closing || entry.opening) {
                  return (
                    <TabWidthMotion
                      key={tab.id}
                      phase={entry.closing ? "closing" : "opening"}
                      width={entry.width}
                      onFinish={() => finishMotion(tab.id)}
                    >
                      {shell}
                    </TabWidthMotion>
                  );
                }
                return (
                  <div key={tab.id} className="contents">
                    {shell}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!IS_MAC && !IS_WIN ? (
          <div className="flex min-w-0 flex-1 items-center justify-center px-4">
            <span className="pointer-events-none truncate text-[11.5px] font-medium text-content-muted select-none">
              {systemTitle}
            </span>
          </div>
        ) : null}
        {onSplit ? (
          <div
            data-titlebar-pane-actions
            role="group"
            aria-label="Split pane"
            className="titlebar-tools flex h-full shrink-0 items-center gap-0.5 px-1"
          >
            <IconButton
              sizeClass="size-7"
              label={withShortcut("Split Pane Right", splitRightShortcut)}
              title={splitDisabled ? REMOTE_SPLIT_EXPLANATION : undefined}
              disabled={splitDisabled}
              onClick={() => onSplit("right")}
            >
              <PaneGlyph layout="columns" />
            </IconButton>
            <IconButton
              sizeClass="size-7"
              label={withShortcut("Split Pane Down", splitDownShortcut)}
              title={splitDisabled ? REMOTE_SPLIT_EXPLANATION : undefined}
              disabled={splitDisabled}
              onClick={() => onSplit("down")}
            >
              <PaneGlyph layout="rows" />
            </IconButton>
          </div>
        ) : null}
        {trailingControls}
      </div>
      {tabMenu && contextTab ? (
        <ExplorerMenu
          x={tabMenu.x}
          y={tabMenu.y}
          width={244}
          items={contextMenuItems}
          ariaLabel={`Tab actions for ${tabCopy(contextTab).headline}`}
          onPick={onPickTabMenu}
          onClose={() => setTabMenu(null)}
        />
      ) : null}
    </header>
  );
}

export const TitleBar = memo(TitleBarComponent);

function MonoTitle({ look, state }: { look: VibeLook; state: VibeState }) {
  return (
    <div
      data-mono-title
      className="flex min-w-0 flex-1 items-center gap-2 px-4"
    >
      <VibeStatusDot
        status={state.status}
        color={look.color}
        className="size-4 shrink-0"
        dotClassName="size-2"
      />
      <span className="min-w-0 truncate text-ui font-medium text-content">
        {look.name}
      </span>
      <span
        data-mono-status={state.status}
        className={`shrink-0 text-ui-sm ${
          state.status === "needs-you"
            ? "text-state-waiting-fg"
            : "text-content-muted"
        }`}
      >
        {VIBE_STATUS_LABEL[state.status]}
      </span>
    </div>
  );
}
