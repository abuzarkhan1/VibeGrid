import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import { Popover } from "../../../shared/ui/Popover";
import { Modal } from "../../../shared/ui/Modal";
import {
  BellOff,
  Bot,
  CheckCheck,
  CircleDot,
  Copy,
  DashboardSquare,
  EyeOff,
  MessageMultiple,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Square,
  Star,
  Trash2,
  X,
} from "../../../shared/ui/icons";
import { copyText } from "../../../platform/tauri/clipboard";
import type { Session } from "../../sessions/model/session";
import type { SettingsSectionId } from "../../settings/model/settings";
import type { RecentProject } from "../../projects/model/recents";
import { useRemoteMachines, remoteRequest } from "../../connections/model/connections";
import { Mascot } from "../kit/Mascot";
import { formatRelativeTime } from "../model/teammateThread.logic";
import {
  buildTeammateRailLayout,
  deriveListEntry,
  type TeammateListEntry,
} from "../model/unread.logic";
import {
  addApprovalRuleForRequest,
  createTeammate,
  hasActiveTeammateWork,
  markTeammateRead,
  removeTeammate,
  setTeammateStatus,
  stopAllTeammates,
  updateTeammate,
} from "../model/teammatesActions";
import { getTeammatesState, useTeammatesState } from "../model/teammatesStore";
import {
  getCachedMcpSettings,
  loadMcpSettings,
  subscribeMcpSettings,
} from "../../settings/model/mcpSettingsCache";
import { buildTeammateRuntimeSignals, teammateMood } from "../model/teammateRuntime";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import {
  openEditTeammateDialog,
  openNewTeammateDialog,
  openTeammateSplitPane,
  openTeammateUi,
} from "../model/teammateUiBus";
import type { TeammateProfile, TeammatesSnapshot } from "../model/types";
import {
  openRemoteTeammateChat,
  remoteTeammateErrorMessage,
} from "../model/remoteTeammates";
import {
  filterRailByQuery,
  loadPinnedOrder,
  reorderPinnedIds,
  savePinnedOrder,
  sortByPinnedOrder,
} from "../model/railOrder";
import {
  getTeammateNotificationLevel,
  setTeammateNotificationLevel,
} from "../model/teammateNotifyPrefs";
import {
  listCrewChannels,
  type CrewChannelRecord,
} from "../model/crewChannels";
import {
  loadManualRailOrder,
  loadRailPrefs,
  loadSidebarSections,
  moveManualRailId,
  saveManualRailOrder,
  saveRailPrefs,
  saveSidebarSections,
  type CrewSidebarSection,
  type RailFilter,
  type RailSort,
} from "../model/sidebarSections";
import { useCrewText } from "../model/crewI18n";
import {
  loadTeammateCapabilities,
  saveTeammateCapabilities,
} from "../model/capabilityGuard";
import {
  loadTeammateUsageSummaries,
  saveTeammateBudget,
} from "../model/teammateSpend";
import {
  buildCrewDeepLink,
  buildDuplicateTeammateDraft,
  copyTeammateApprovalRules,
  exportTeammateTemplateJson,
  loadHiddenTeammateIds,
  scheduleSoftDeleteTeammate,
  setTeammateHidden,
} from "../model/teammatesLifecycle";
import { ChannelCreateDialog } from "./ChannelCreateDialog";
import { TeammateUndoToast } from "./TeammateUndoToast";
import { CREW_HQ_ID, CREW_WARROOM_ID } from "./CrewHqView";

type MenuState =
  | { kind: "element"; id: string; anchor: HTMLElement }
  | { kind: "point"; id: string; x: number; y: number }
  | null;

function statusDotClass(entry: TeammateListEntry): string {
  if (entry.status === "waiting") return "tm-dot--waiting";
  if (entry.unread) return "tm-dot--unread";
  if (entry.status === "working") return "tm-dot--working tm-dot--pulse";
  return "";
}

export function mcpServerConnected(status: string): boolean {
  if (/not connected|disconnected|failed|error|needs auth|✘|✗|✖|disabled/i.test(status)) {
    return false;
  }
  return /connect|✔|✓|ready|healthy/i.test(status);
}

export function TeammatesRail({
  activeTeammateId,
  sessions = [],
  onOpenSettingsSection,
  onStopSession,
}: {
  readonly activeTeammateId?: string | null | undefined;
  readonly recents?: readonly RecentProject[] | undefined;
  readonly sessions?: readonly Session[] | undefined;
  readonly onOpenSettingsSection?: ((section: SettingsSectionId) => void) | undefined;
  readonly onStopSession?: ((sessionId: string) => void) | undefined;
}) {
  const state = useTeammatesState();
  const { t } = useCrewText();
  const { machines } = useRemoteMachines(true);
  const [computerFilter, setComputerFilter] = useState<string>("local");
  const [remoteSnapshot, setRemoteSnapshot] = useState<TeammatesSnapshot | null>(null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteRefresh, setRemoteRefresh] = useState(0);
  const [remoteRowBusy, setRemoteRowBusy] = useState<string | null>(null);
  const [remoteWaitingCount, setRemoteWaitingCount] = useState<Record<string, number>>({});
  const [menu, setMenu] = useState<MenuState>(null);
  const [removing, setRemoving] = useState<TeammateProfile | null>(null);
  const [removingComputerId, setRemovingComputerId] = useState<string | null>(null);
  const ensuredMainRef = useRef<Set<string>>(new Set());
  const [stopAllConfirm, setStopAllConfirm] = useState(false);
  const [stopAllAnchor, setStopAllAnchor] = useState<HTMLElement | null>(null);
  const [moreUnreads, setMoreUnreads] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [mcpSummary, setMcpSummary] = useState<{ connected: number; total: number }>(() => ({
    connected: 0,
    total: 0,
  }));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pinOrder, setPinOrder] = useState<string[]>(() => loadPinnedOrder());
  const [dragTileId, setDragTileId] = useState<string | null>(null);
  const [dropTileId, setDropTileId] = useState<string | null>(null);
  const [channels, setChannels] = useState<CrewChannelRecord[]>([]);
  const [channelDialogOpen, setChannelDialogOpen] = useState(false);
  const [railPrefs, setRailPrefs] = useState(() => loadRailPrefs());
  const [sidebarSections, setSidebarSections] = useState<CrewSidebarSection[]>(() =>
    loadSidebarSections(),
  );
  const [manualOrder, setManualOrder] = useState<string[]>(() => loadManualRailOrder());
  const [folderDraftOpen, setFolderDraftOpen] = useState(false);
  const [folderDraftName, setFolderDraftName] = useState("");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => loadHiddenTeammateIds());
  const [showHidden, setShowHidden] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
    cancel: () => void;
  } | null>(null);
  const pendingDeleteRef = useRef<typeof pendingDelete>(null);
  pendingDeleteRef.current = pendingDelete;
  useEffect(() => {
    return () => {
      pendingDeleteRef.current?.cancel();
    };
  }, []);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const refreshChannels = () => {
      void listCrewChannels().then(setChannels);
    };
    refreshChannels();
    window.addEventListener("vibegrid:crew-channels-changed", refreshChannels);
    return () => window.removeEventListener("vibegrid:crew-channels-changed", refreshChannels);
  }, []);

  const mcpCwd = useMemo(() => {
    const active =
      state.profiles.find((p) => p.id === activeTeammateId) ??
      state.profiles.find((p) => Array.isArray(p.scope.projects) && p.scope.projects.length > 0);
    return active && Array.isArray(active.scope.projects) ? (active.scope.projects[0] ?? "") : "";
  }, [state.profiles, activeTeammateId]);

  useEffect(() => {
    const apply = (snap: ReturnType<typeof getCachedMcpSettings>) => {
      const servers = (snap?.servers ?? []).filter((s) => s.enabled !== false);
      const connected = servers.filter((s) => mcpServerConnected(s.status)).length;
      setMcpSummary({ connected, total: servers.length });
    };
    apply(getCachedMcpSettings(mcpCwd));
    const unsubscribe = subscribeMcpSettings(mcpCwd, apply);
    void loadMcpSettings(mcpCwd, false, { claudeHealth: true }).then(apply).catch(() => undefined);
    const timer = setInterval(() => {
      if (document.hidden || !document.hasFocus()) return;
      void loadMcpSettings(mcpCwd, true, { claudeHealth: true }).then(apply).catch(() => undefined);
    }, 60_000);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, [mcpCwd]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && document.hasFocus()) setNow(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (computerFilter === "local") {
      setRemoteSnapshot(null);
      setRemoteError(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setRemoteLoading(true);
      try {
        const snap = await remoteRequest<TeammatesSnapshot>(computerFilter, "teammates.snapshot", {});
        if (cancelled) return;
        if (
          !snap.profiles?.some((p) => p.kind === "main") &&
          !ensuredMainRef.current.has(computerFilter)
        ) {
          ensuredMainRef.current.add(computerFilter);
          try {
            await remoteRequest(computerFilter, "teammates.ensure_main", {});
            if (cancelled) return;
            const refreshed = await remoteRequest<TeammatesSnapshot>(computerFilter, "teammates.snapshot", {});
            if (cancelled) return;
            setRemoteSnapshot(refreshed);
          } catch (err) {
            if (!cancelled) {
              setRemoteSnapshot(snap);
              setRemoteError(remoteTeammateErrorMessage(err));
            }
            return;
          }
        }
        setRemoteSnapshot(snap);
        setRemoteError(null);
      } catch (err) {
        if (!cancelled) setRemoteError(remoteTeammateErrorMessage(err));
      } finally {
        if (!cancelled) setRemoteLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [computerFilter, remoteRefresh]);

  useEffect(() => {
    if (machines.length === 0) {
      setRemoteWaitingCount({});
      return;
    }
    let cancelled = false;
    const refreshCounts = () => {
      Promise.all(
        machines.map(async (m) => {
          try {
            const snap = await remoteRequest<TeammatesSnapshot>(m.id, "teammates.snapshot", {});
            const count = (snap.profiles ?? []).filter((p) => p.status === "waiting").length;
            return [m.id, count] as const;
          } catch {
            return [m.id, 0] as const;
          }
        }),
      ).then((pairs) => {
        if (!cancelled) setRemoteWaitingCount(Object.fromEntries(pairs));
      });
    };
    refreshCounts();
    const timer = setInterval(refreshCounts, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [machines]);

  const entries = useMemo(() => {
    const signals = buildTeammateRuntimeSignals(sessions);
    const blocksBySession = new Map(sessions.map((s) => [s.id, s.blocks]));
    return state.profiles
      .map((profile) =>
        deriveListEntry(profile, {
          tasks: state.tasks,
          delegations: state.delegations,
          signals,
          sessionBlocks: blocksBySession.get(profile.sessionId),
          now,
        }),
      )
      .sort((a, b) => b.activityAt - a.activityAt);
  }, [state.profiles, state.tasks, state.delegations, sessions, now]);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const baseLayout = useMemo(() => buildTeammateRailLayout(entries), [entries]);
  const layout = useMemo(() => {
    const orderedTiles = sortByPinnedOrder(baseLayout.tiles, pinOrder);
    if (!searchQuery.trim()) {
      return { ...baseLayout, tiles: orderedTiles };
    }
    return {
      ...baseLayout,
      tiles: filterRailByQuery(orderedTiles, searchQuery),
      needsYou: filterRailByQuery(baseLayout.needsYou, searchQuery),
      rest: filterRailByQuery(baseLayout.rest, searchQuery),
    };
  }, [baseLayout, pinOrder, searchQuery]);
  const waitingTotal = useMemo(
    () => entries.filter((e) => e.status === "waiting").length,
    [entries],
  );
  const workingTotal = useMemo(
    () => entries.filter((e) => e.status === "working").length,
    [entries],
  );
  const anyActive = hasActiveTeammateWork(state) || entries.some((e) => e.status === "working");

  const checkMoreUnreads = useCallback(() => {
    const root = scrollerRef.current;
    if (!root) {
      setMoreUnreads(false);
      return;
    }
    const rootRect = root.getBoundingClientRect();
    const nodes = root.querySelectorAll<HTMLElement>("[data-unread='true']");
    let below = false;
    nodes.forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.top >= rootRect.bottom - 12 || rect.bottom > rootRect.bottom + 4) below = true;
    });
    setMoreUnreads(below);
  }, []);

  useEffect(() => {
    checkMoreUnreads();
  }, [layout, checkMoreUnreads]);

  const runStopAll = async () => {
    setStopAllConfirm(false);
    if (computerFilter !== "local") {
      setRemoteRowBusy("__all__");
      try {
        await remoteRequest(computerFilter, "teammates.stop_all", {});
        setRemoteRefresh((n) => n + 1);
      } catch (err) {
        setRemoteError(remoteTeammateErrorMessage(err));
      } finally {
        setRemoteRowBusy(null);
      }
      return;
    }
    const bridge = getTeammateTurnBridge();
    for (const profile of state.profiles) {
      const entry = entries.find((e) => e.profile.id === profile.id);
      if (entry?.status === "working" || entry?.status === "waiting") {
        bridge?.stop(profile.sessionId);
        onStopSession?.(profile.sessionId);
      }
    }
    for (const task of state.tasks) {
      if (task.workerSessionId && ["working", "starting", "waiting", "queued"].includes(task.state)) {
        bridge?.stop(task.workerSessionId);
        onStopSession?.(task.workerSessionId);
      }
    }
    try {
      await stopAllTeammates();
    } catch {
    }
  };

  const runProfileAction = (id: string, action: string) => {
    const current = getTeammatesState().profiles.find((p) => p.id === id);
    if (!current) return;
    if (action === "open") {
      openProfile(id);
    } else if (action === "edit") {
      openEditTeammateDialog(id);
    } else if (action === "pin" && current.kind !== "main") {
      void updateTeammate(id, { pinned: !current.pinned }).catch(() => {});
    } else if (action === "read") {
      const entry = entriesRef.current.find((e) => e.profile.id === id);
      const isUnread = entry ? entry.unread : Boolean(current.markedUnread);
      void markTeammateRead(id, {
        readAt: Date.now(),
        markedUnread: !isUnread,
      }).catch(() => {});
    } else if (action === "stop") {
      onStopSession?.(current.sessionId);
      getTeammateTurnBridge()?.stop(current.sessionId);
      void setTeammateStatus(id, "paused").catch(() => {});
    } else if (action === "remove" && current.kind !== "main") {
      setRemovingComputerId(null);
      setRemoving(current);
    }
  };

  const askRemoveRemote = (profile: TeammateProfile) => {
    setRemovingComputerId(computerFilter === "local" ? null : computerFilter);
    setRemoving(profile);
  };

  const openRemoteProfile = async (profile: TeammateProfile) => {
    if (computerFilter === "local" || remoteRowBusy) return;
    const machineId = computerFilter;
    setRemoteError(null);
    setRemoteRowBusy(profile.id);
    try {
      await openRemoteTeammateChat(machineId, profile);
      void remoteRequest(machineId, "teammates.mark_read", {
        teammateId: profile.id,
        readAt: Date.now(),
        markedUnread: false,
      }).catch(() => undefined);
    } catch (err) {
      setRemoteError(remoteTeammateErrorMessage(err));
    } finally {
      setRemoteRowBusy(null);
    }
  };

  const runRemoteProfileAction = async (profile: TeammateProfile, action: string) => {
    setMenu(null);
    if (computerFilter === "local") return;
    const machineId = computerFilter;
    if (action === "open") {
      await openRemoteProfile(profile);
      return;
    }
    if (action === "remove") {
      askRemoveRemote(profile);
      return;
    }
    setRemoteError(null);
    setRemoteRowBusy(profile.id);
    try {
      if (action === "read") {
        await remoteRequest(machineId, "teammates.mark_read", {
          teammateId: profile.id,
          readAt: Date.now(),
          markedUnread: !profile.markedUnread,
        });
      } else if (action === "stop") {
        await remoteRequest(machineId, "teammates.set_status", { id: profile.id, status: "paused" });
      } else if (action === "resume") {
        await remoteRequest(machineId, "teammates.set_status", { id: profile.id, status: "idle" });
      }
      setRemoteRefresh((n) => n + 1);
    } catch (err) {
      setRemoteError(remoteTeammateErrorMessage(err));
    } finally {
      setRemoteRowBusy(null);
    }
  };

  useEffect(() => {
    if (!isTauri()) return;
    const pending = listen<{ action?: string; teammateId?: string }>(
      "teammate-menu-action",
      (event) => {
        const { action, teammateId } = event.payload ?? {};
        if (action && teammateId) runProfileAction(teammateId, action);
      },
    );
    return () => {
      void pending.then((unlisten) => unlisten()).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openContextMenu = (profile: TeammateProfile, x: number, y: number) => {
    setMenu({ kind: "point", id: profile.id, x, y });
  };

  const openProfile = (id: string) => {
    openTeammateUi(id);
    void markTeammateRead(id).catch(() => {});
  };

  const activeLocalMenuEntry =
    menu && !menu.id.startsWith("remote:")
      ? entries.find((entry) => entry.profile.id === menu.id) ?? null
      : null;

  const renderRow = (entry: TeammateListEntry) => {
    const { profile } = entry;
    const active = activeTeammateId === profile.id;

    return (
      <div key={profile.id} className="tm-row-wrap">
        <button
          type="button"
          data-teammate-row={profile.id}
          data-unread={entry.unread ? "true" : "false"}
          className="tm-row"
          data-active={active ? "true" : "false"}
          title={profile.role || profile.name}
          onClick={() => openProfile(profile.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            openContextMenu(profile, e.clientX, e.clientY);
          }}
        >
          <Mascot
            shape={profile.mascot.shape}
            color={profile.mascot.color}
            kind={profile.kind}
            main={profile.kind === "main"}
            size="row"
            mood={teammateMood(entry)}
            seed={profile.id}
          />
          <span className="tm-row__main">
            <span className="tm-row__top">
              <span className="tm-row__name">{profile.name}</span>
              <span className="tm-row__time">{formatRelativeTime(entry.activityAt, now)}</span>
            </span>
            <span className="tm-row__bottom">
              <span className={`tm-row__preview${entry.waitingLine ? " tm-row__preview--waiting" : ""}`}>
                {entry.waitingLine ?? entry.preview}
              </span>
              <span className="tm-row__dots">
                {entry.status === "working" ? <span className="tm-dot tm-dot--working tm-dot--pulse" /> : null}
                {entry.status === "waiting" ? (
                  <span className="tm-dot tm-dot--waiting" />
                ) : entry.unreadCount > 0 ? (
                  <span className="tm-unread-badge" aria-label={`${entry.unreadCount} unread`}>
                    {entry.unreadCount > 9 ? "9+" : entry.unreadCount}
                  </span>
                ) : null}
              </span>
            </span>
          </span>
        </button>
        <button
          type="button"
          className="tm-icon-btn tm-row__menu"
          aria-label={`More actions for ${profile.name}`}
          aria-expanded={menu?.id === profile.id}
          onClick={(e) => {
            e.stopPropagation();
            setMenu((current) =>
              current?.id === profile.id
                ? null
                : { kind: "element", id: profile.id, anchor: e.currentTarget },
            );
          }}
        >
          <MoreHorizontal className="size-4" />
        </button>
      </div>
    );
  };

  const remoteProfiles = computerFilter === "local" ? [] : (remoteSnapshot?.profiles ?? []);
  const remoteAnyActive = remoteProfiles.some(
    (p) => p.status === "working" || p.status === "waiting",
  );

  const renderRemoteRow = (p: TeammateProfile) => {
    const menuKey = `remote:${p.id}`;
    const isMain = p.kind === "main";
    return (
      <div key={p.id} className="tm-row-wrap" data-remote-busy={remoteRowBusy === p.id ? "true" : "false"}>
        <button
          type="button"
          data-remote-teammate-row={p.id}
          className="tm-row"
          title={p.role || p.name}
          onClick={() => void openRemoteProfile(p)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ kind: "point", id: menuKey, x: e.clientX, y: e.clientY });
          }}
        >
          <Mascot
            shape={p.mascot.shape}
            color={p.mascot.color}
            kind={p.kind}
            main={isMain}
            size="row"
            mood={p.status === "waiting" ? "waiting" : p.status === "working" ? "working" : "idle"}
            still={false}
          />
          <span className="tm-row__main">
            <span className="tm-row__top">
              <span className="tm-row__name">{p.name}</span>
              <span className="tm-row__time">{formatRelativeTime(p.updatedAt, now)}</span>
            </span>
            <span className="tm-row__bottom">
              <span className={`tm-row__preview${p.status === "waiting" ? " tm-row__preview--waiting" : ""}`}>
                {p.status === "working" ? "Working on the remote computer…" : p.role || p.status}
              </span>
              <span className="tm-row__dots">
                {p.status === "working" ? <span className="tm-dot tm-dot--working tm-dot--pulse" /> : null}
                {p.status === "waiting" || p.markedUnread ? (
                  <span className={`tm-dot ${p.status === "waiting" ? "tm-dot--waiting" : "tm-dot--unread"}`} />
                ) : null}
              </span>
            </span>
          </span>
        </button>
        <button
          type="button"
          className="tm-icon-btn tm-row__menu"
          aria-label={`More actions for ${p.name} on remote computer`}
          aria-expanded={menu?.id === menuKey}
          onClick={(e) => {
            e.stopPropagation();
            setMenu((current) =>
              current?.id === menuKey
                ? null
                : { kind: "element", id: menuKey, anchor: e.currentTarget },
            );
          }}
        >
          <MoreHorizontal className="size-4" />
        </button>
        {menu && menu.id === menuKey ? (
          <Popover
            anchor={menu.kind === "element" ? menu.anchor : { x: menu.x, y: menu.y }}
            onDismiss={() => setMenu(null)}
            width={204}
            autoFocus={false}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="tm">
              <div className="tm-menu" role="menu" aria-label={`${p.name} remote actions`}>
                <button type="button" className="tm-menu__item" role="menuitem" onClick={() => void runRemoteProfileAction(p, "open")}>
                  <MessageSquare className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  Open
                </button>
                <button type="button" className="tm-menu__item" role="menuitem" onClick={() => void runRemoteProfileAction(p, "read")}>
                  {p.markedUnread ? (
                    <CheckCheck className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  ) : (
                    <CircleDot className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  )}
                  {p.markedUnread ? "Mark read" : "Mark unread"}
                </button>
                {p.status === "working" || p.status === "waiting" ? (
                  <button type="button" className="tm-menu__item" role="menuitem" onClick={() => void runRemoteProfileAction(p, "stop")}>
                    <Square className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                    Stop
                  </button>
                ) : p.status === "paused" ? (
                  <button type="button" className="tm-menu__item" role="menuitem" onClick={() => void runRemoteProfileAction(p, "resume")}>
                    <Play className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                    Resume
                  </button>
                ) : null}
                {!isMain ? (
                  <>
                    <div className="tm-menu__sep" />
                    <button type="button" className="tm-menu__item tm-menu__item--danger" role="menuitem" onClick={() => void runRemoteProfileAction(p, "remove")}>
                      <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                      Remove
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </Popover>
        ) : null}
      </div>
    );
  };

  return (
    <section aria-label="Crew" className="tm tm-rail">
      <div className="tm-rail__header">
        <h2 className="tm-rail__title">
          <Bot className="size-4 text-content-muted" strokeWidth={1.75} />
          Crew
        </h2>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="tm-icon-btn"
            aria-label="Filter teammates"
            title="Filter teammates"
            aria-pressed={searchOpen}
            onClick={() => {
              setSearchOpen((v) => {
                if (v) setSearchQuery("");
                return !v;
              });
            }}
          >
            <Search className="size-3.5" />
          </button>
          <button
            type="button"
            className="tm-icon-btn"
            aria-label="New teammate"
            title="New teammate"
            onClick={() => openNewTeammateDialog()}
          >
            <Plus className="size-4" />
          </button>
        </div>
      </div>

      {searchOpen ? (
        <div className="px-2.5 pb-1.5">
          <div className="tm-lib-search h-8">
            <Search className="size-3.5 shrink-0 text-content-muted" />
            <input
              type="search"
              value={searchQuery}
              autoFocus
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter crew…"
              aria-label="Filter crew"
            />
            {searchQuery ? (
              <button
                type="button"
                className="tm-icon-btn size-5"
                aria-label="Clear filter"
                onClick={() => setSearchQuery("")}
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {computerFilter === "local" ? (
        <div className="tm-rail-nav" role="navigation" aria-label="Crew views">
          <button
            type="button"
            className="tm-rail-nav__btn"
            data-active={activeTeammateId === CREW_HQ_ID ? "true" : "false"}
            onClick={() => openTeammateUi(CREW_HQ_ID)}
          >
            <DashboardSquare className="size-3.5 shrink-0 text-content-muted" />
            <span className="min-w-0 flex-1 truncate">Mission Control</span>
            {waitingTotal > 0 ? (
              <span className="tm-unread-badge tm-unread-badge--waiting">{waitingTotal}</span>
            ) : workingTotal > 0 ? (
              <span className="tm-dot tm-dot--working tm-dot--pulse" />
            ) : null}
          </button>
          <button
            type="button"
            className="tm-rail-nav__btn"
            data-active={activeTeammateId === CREW_WARROOM_ID ? "true" : "false"}
            onClick={() => openTeammateUi(CREW_WARROOM_ID)}
          >
            <MessageMultiple className="size-3.5 shrink-0 text-content-muted" />
            <span className="min-w-0 flex-1 truncate">#crew War Room</span>
          </button>
          {channels
            .filter((c) => c.channelId !== "crew" && !c.archivedAt)
            .map((ch) => (
              <button
                key={ch.channelId}
                type="button"
                className="tm-rail-nav__btn"
                data-active={activeTeammateId === `channel:${ch.channelId}` ? "true" : "false"}
                onClick={() => openTeammateUi(`channel:${ch.channelId}`)}
              >
                <MessageMultiple className="size-3.5 shrink-0 text-content-muted" />
                <span className="min-w-0 flex-1 truncate">#{ch.name}</span>
              </button>
            ))}
          <button
            type="button"
            className="tm-rail-nav__btn text-content-muted"
            onClick={() => setChannelDialogOpen(true)}
          >
            <Plus className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{t("crew.rail.newChannel")}</span>
          </button>
        </div>
      ) : null}

      {computerFilter === "local" ? (
        <div className="flex flex-col gap-1">
          <div className="tm-rail-filters" role="group" aria-label="Filter teammates">
            {(["all", "waiting", "working", "unread"] as readonly RailFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                className="tm-rail-filter-chip"
                aria-pressed={railPrefs.filter === f}
                onClick={() => {
                  const next = { ...railPrefs, filter: f };
                  setRailPrefs(next);
                  saveRailPrefs(next);
                }}
              >
                {f === "all"
                  ? t("crew.filter.all")
                  : f === "waiting"
                    ? t("crew.filter.waiting")
                    : f === "working"
                      ? t("crew.filter.working")
                      : t("crew.filter.unread")}
              </button>
            ))}
            <button
              type="button"
              className="tm-rail-filter-chip"
              title={t("crew.rail.newFolder")}
              onClick={() => setFolderDraftOpen((v) => !v)}
            >
              + {t("crew.rail.newFolder")}
            </button>
            <select
              aria-label="Sort teammates"
              className="ml-auto h-[22px] rounded-full border border-[var(--tm-border)] bg-transparent px-2 text-[10.5px] text-content-muted"
              value={railPrefs.sort}
              onChange={(e) => {
                const next = { ...railPrefs, sort: e.target.value as RailSort };
                setRailPrefs(next);
                saveRailPrefs(next);
              }}
            >
              <option value="recent">Recent</option>
              <option value="name">Name</option>
              <option value="manual">Manual</option>
            </select>
          </div>
          {folderDraftOpen ? (
            <form
              className="flex items-center gap-1 px-2 pb-1"
              onSubmit={(e) => {
                e.preventDefault();
                const name = folderDraftName.trim();
                if (!name) return;
                const next: CrewSidebarSection[] = [
                  ...sidebarSections,
                  {
                    id: `sec-${Date.now().toString(36)}`,
                    name,
                    collapsed: false,
                    teammateIds: [],
                  },
                ];
                setSidebarSections(next);
                saveSidebarSections(next);
                setFolderDraftName("");
                setFolderDraftOpen(false);
              }}
            >
              <input
                aria-label="New folder name"
                className="tm-input h-6 flex-1 text-[11px]"
                placeholder="Folder name…"
                value={folderDraftName}
                onChange={(e) => setFolderDraftName(e.target.value)}
              />
              <button type="submit" className="tm-btn tm-btn--sm tm-btn--primary">
                Add
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {machines.length > 0 ? (
        <div className="tm-rail__computers" role="group" aria-label="Computer filter">
          <button
            type="button"
            className="tm-rail__computer"
            aria-pressed={computerFilter === "local"}
            onClick={() => setComputerFilter("local")}
          >
            This computer
          </button>
          {machines.map((m) => (
            <button
              key={m.id}
              type="button"
              className="tm-rail__computer"
              aria-pressed={computerFilter === m.id}
              onClick={() => setComputerFilter(m.id)}
            >
              {remoteWaitingCount[m.id] ? <span className="tm-dot tm-dot--waiting" /> : null}
              <span className="max-w-32 truncate">{m.name}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="tm-rail__scroll" ref={scrollerRef} onScroll={checkMoreUnreads}>
        {computerFilter !== "local" ? (
          <div className="px-2 py-2">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="m-0 text-[11.5px] text-content-muted">
                Teammates on this remote computer.
              </p>
              <button
                type="button"
                className="tm-btn tm-btn--ghost tm-btn--sm"
                disabled={remoteLoading}
                onClick={() => setRemoteRefresh((n) => n + 1)}
              >
                {remoteLoading ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            {remoteError ? (
              <div className="tm-banner mx-2 mb-2 flex flex-col items-start gap-2" role="alert">
                <span>{remoteError}</span>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  disabled={remoteLoading}
                  onClick={() => setRemoteRefresh((n) => n + 1)}
                >
                  Retry
                </button>
              </div>
            ) : null}
            {remoteProfiles.length === 0 ? (
              !remoteError || remoteLoading ? (
                <p className="px-2 text-[12px] text-content-muted">
                  {remoteSnapshot ? "No teammates on this computer yet." : "Connecting to remote computer…"}
                </p>
              ) : null
            ) : (
              remoteProfiles.map(renderRemoteRow)
            )}
          </div>
        ) : (
          <>
            <div className="tm-tiles" role="group" aria-label="Pinned teammates">
              {layout.tiles
                .filter((entry) => !hiddenIds.has(entry.profile.id))
                .map((entry) => (
                <div
                  key={entry.profile.id}
                  className={`tm-tile ${dropTileId === entry.profile.id && dragTileId !== entry.profile.id ? "tm-tile--drop-target" : ""}`}
                  draggable
                  onDragStart={(e) => {
                    setDragTileId(entry.profile.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", entry.profile.id);
                  }}
                  onDragOver={(e) => {
                    if (!dragTileId || dragTileId === entry.profile.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dropTileId !== entry.profile.id) setDropTileId(entry.profile.id);
                  }}
                  onDragLeave={() => {
                    if (dropTileId === entry.profile.id) setDropTileId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragTileId || e.dataTransfer.getData("text/plain");
                    setDragTileId(null);
                    setDropTileId(null);
                    if (!from || from === entry.profile.id) return;
                    const currentIds = layout.tiles.map((t) => t.profile.id);
                    const nextOrder = reorderPinnedIds(currentIds, from, entry.profile.id);
                    setPinOrder(nextOrder);
                    savePinnedOrder(nextOrder);
                  }}
                  onDragEnd={() => {
                    setDragTileId(null);
                    setDropTileId(null);
                  }}
                >
                  <button
                    type="button"
                    className="tm-tile__btn"
                    data-active={activeTeammateId === entry.profile.id ? "true" : "false"}
                    title={entry.profile.role ? `${entry.profile.name} — ${entry.profile.role}` : entry.profile.name}
                    onClick={() => openProfile(entry.profile.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openContextMenu(entry.profile, e.clientX, e.clientY);
                    }}
                  >
                    <span className="tm-tile__mascot">
                      <Mascot
                        shape={entry.profile.mascot.shape}
                        color={entry.profile.mascot.color}
                        kind={entry.profile.kind}
                        main={entry.profile.kind === "main"}
                        size="tile"
                        mood={teammateMood(entry)}
                        seed={entry.profile.id}
                      />
                      {entry.profile.kind === "main" ? (
                        <span className="tm-tile__star" aria-label="Lead coordinator" title="Lead">
                          <Star className="size-2.5" fill="currentColor" strokeWidth={2} />
                        </span>
                      ) : null}
                      {entry.unreadCount > 0 ? (
                        <span className="tm-unread-badge tm-tile__badge" aria-label={`${entry.unreadCount} unread`}>
                          {entry.unreadCount > 9 ? "9+" : entry.unreadCount}
                        </span>
                      ) : statusDotClass(entry) ? (
                        <span className={`tm-dot tm-tile__status ${statusDotClass(entry)}`} />
                      ) : null}
                    </span>
                    <span className="tm-tile__name">{entry.profile.name}</span>
                  </button>
                </div>
              ))}
              {layout.alone ? (
                <div className="tm-tile">
                  <button
                    type="button"
                    className="tm-tile__btn"
                    title="New teammate"
                    onClick={() => openNewTeammateDialog()}
                  >
                    <span className="tm-tile__mascot tm-tile__add">
                      <Plus className="size-5 text-content-muted" />
                    </span>
                    <span className="tm-tile__name text-content-muted">+ New mate</span>
                  </button>
                </div>
              ) : null}
            </div>

            {layout.needsYou
              .filter((e) => pendingDelete?.id !== e.profile.id)
              .filter((e) =>
                railPrefs.filter === "all"
                  ? true
                  : railPrefs.filter === "waiting"
                    ? e.status === "waiting"
                    : railPrefs.filter === "working"
                      ? e.status === "working"
                      : e.unread,
              ).length > 0 ? (
              <div role="group" aria-label={t("crew.hq.needsYou")}>
                <div className="tm-section-label tm-section-label--needs">{t("crew.hq.needsYou")}</div>
                {layout.needsYou
                  .filter((e) => pendingDelete?.id !== e.profile.id)
                  .filter((e) =>
                    railPrefs.filter === "all"
                      ? true
                      : railPrefs.filter === "waiting"
                        ? e.status === "waiting"
                        : railPrefs.filter === "working"
                          ? e.status === "working"
                          : e.unread,
                  )
                  .map(renderRow)}
              </div>
            ) : null}

            {(() => {
              const visibleRest = layout.rest
                .filter((e) => !hiddenIds.has(e.profile.id) && pendingDelete?.id !== e.profile.id)
                .filter((e) =>
                  railPrefs.filter === "all"
                    ? true
                    : railPrefs.filter === "waiting"
                      ? e.status === "waiting"
                      : railPrefs.filter === "working"
                        ? e.status === "working"
                        : e.unread,
                );
              const manualIndex = new Map(manualOrder.map((id, idx) => [id, idx]));
              const sortList = (list: TeammateListEntry[]) =>
                list.slice().sort((a, b) => {
                  if (railPrefs.sort === "name") {
                    return a.profile.name.localeCompare(b.profile.name);
                  }
                  if (railPrefs.sort === "recent") {
                    return (b.activityAt ?? 0) - (a.activityAt ?? 0);
                  }
                  const ia = manualIndex.get(a.profile.id) ?? Number.MAX_SAFE_INTEGER;
                  const ib = manualIndex.get(b.profile.id) ?? Number.MAX_SAFE_INTEGER;
                  if (ia !== ib) return ia - ib;
                  return a.profile.name.localeCompare(b.profile.name);
                });
              const assignedIds = new Set<string>();
              const folderGroups = sidebarSections.map((section) => {
                const memberSet = new Set(section.teammateIds);
                const items = sortList(
                  visibleRest.filter((e) => {
                    if (!memberSet.has(e.profile.id)) return false;
                    assignedIds.add(e.profile.id);
                    return true;
                  }),
                );
                return { section, items };
              });
              const ungrouped = sortList(
                visibleRest.filter((e) => !assignedIds.has(e.profile.id)),
              );
              return (
                <>
                  {folderGroups.map(({ section, items }) => (
                    <div key={section.id} role="group" aria-label={section.name} data-crew-folder={section.id}>
                      <div className="flex items-center justify-between pr-2">
                        <button
                          type="button"
                          aria-expanded={!section.collapsed}
                          className="tm-section-label flex flex-1 items-center gap-1 text-left"
                          onClick={() => {
                            const next = sidebarSections.map((s) =>
                              s.id === section.id ? { ...s, collapsed: !s.collapsed } : s,
                            );
                            setSidebarSections(next);
                            saveSidebarSections(next);
                          }}
                        >
                          <span>{section.collapsed ? "▸" : "▾"}</span>
                          <span>
                            {section.name} ({items.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          className="text-[10.5px] text-content-muted hover:text-danger-fg"
                          aria-label={`Remove folder ${section.name}`}
                          onClick={() => {
                            const next = sidebarSections.filter((s) => s.id !== section.id);
                            setSidebarSections(next);
                            saveSidebarSections(next);
                          }}
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                      {!section.collapsed ? items.map(renderRow) : null}
                    </div>
                  ))}
                  {ungrouped.length > 0 ? (
                    <div role="group" aria-label="My crew">
                      {layout.needsYou.length > 0 || folderGroups.length > 0 ? (
                        <div className="tm-section-label">My crew</div>
                      ) : null}
                      {ungrouped.map(renderRow)}
                    </div>
                  ) : null}
                </>
              );
            })()}

            {entries.filter((e) => hiddenIds.has(e.profile.id) && e.profile.kind !== "main").length > 0 ? (
              <div className="px-2 pt-2">
                <button
                  type="button"
                  aria-expanded={showHidden}
                  className="tm-section-label flex w-full items-center justify-between text-left"
                  onClick={() => setShowHidden((v) => !v)}
                >
                  <span>
                    {t("crew.rail.hidden", {
                      count: entries.filter(
                        (e) => hiddenIds.has(e.profile.id) && e.profile.kind !== "main",
                      ).length,
                    })}
                  </span>
                </button>
                {showHidden
                  ? entries
                      .filter((e) => hiddenIds.has(e.profile.id) && e.profile.kind !== "main")
                      .map((entry) => (
                        <div key={entry.profile.id} className="flex items-center justify-between gap-2 px-2 py-1 text-[12px]">
                          <span className="truncate text-content-muted">{entry.profile.name}</span>
                          <button
                            type="button"
                            className="tm-btn tm-btn--sm tm-btn--ghost"
                            onClick={() => setHiddenIds(setTeammateHidden(entry.profile.id, false))}
                          >
                            <RotateCcw className="size-3" />
                            Restore
                          </button>
                        </div>
                      ))
                  : null}
              </div>
            ) : null}
          </>
        )}

        {moreUnreads ? (
          <button
            type="button"
            className="tm-more-unreads"
            onClick={() => {
              const root = scrollerRef.current;
              if (!root) return;
              const rootRect = root.getBoundingClientRect();
              const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-unread='true']"));
              const target = nodes.find((n) => n.getBoundingClientRect().bottom > rootRect.bottom - 4) ?? nodes[0];
              target?.scrollIntoView({ behavior: "smooth", block: "center" });
              setTimeout(checkMoreUnreads, 350);
            }}
          >
            More unreads
          </button>
        ) : null}
      </div>

      <div className="tm-rail__foot">
        {(computerFilter === "local" ? anyActive : remoteAnyActive) ? (
          <button
            type="button"
            className="tm-stop-all"
            onClick={(e) => { setStopAllAnchor(e.currentTarget); setStopAllConfirm(true); }}
          >
            <Square className="size-3" />
            Stop all
          </button>
        ) : <span />}
        {stopAllConfirm && stopAllAnchor ? (
          <Popover anchor={stopAllAnchor} onDismiss={() => setStopAllConfirm(false)} width={248}>
            <div className="tm flex flex-col gap-3 p-3.5 text-xs leading-relaxed">
              <strong className="text-[12.5px]">Stop all teammate work?</strong>
              <span className="text-content-muted">Interrupts active chats, worker tasks and open hand-offs.</span>
              <div className="flex justify-end gap-2 pt-0.5">
                <button type="button" className="tm-btn tm-btn--sm" onClick={() => setStopAllConfirm(false)}>Cancel</button>
                <button type="button" className="tm-btn tm-btn--sm tm-btn--danger" onClick={() => void runStopAll()}>Stop all</button>
              </div>
            </div>
          </Popover>
        ) : null}
        <button
          type="button"
          className="tm-mcp-pill"
          title={`${mcpSummary.connected} of ${mcpSummary.total} MCP servers connected — open MCP settings`}
          data-mcp-connected={mcpSummary.connected > 0 ? "true" : "false"}
          onClick={() => onOpenSettingsSection?.("mcp")}
        >
          <Plug className="size-3" />
          <span
            className={`tm-dot ${mcpSummary.connected > 0 ? "tm-dot--done" : ""}`}
            style={{ width: 6, height: 6 }}
          />
          {mcpSummary.connected > 0
            ? `MCP connected${mcpSummary.total > 1 ? ` (${mcpSummary.connected})` : ""}`
            : mcpSummary.total > 0
              ? "MCP not connected"
              : "MCP"}
        </button>
      </div>

      {menu && activeLocalMenuEntry ? (
        <Popover
          anchor={menu.kind === "element" ? menu.anchor : { x: menu.x, y: menu.y }}
          onDismiss={() => setMenu(null)}
          width={204}
          autoFocus={false}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="tm">
            <div className="tm-menu" role="menu" aria-label={`${activeLocalMenuEntry.profile.name} actions`}>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  openProfile(activeLocalMenuEntry.profile.id);
                }}
              >
                <MessageSquare className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Open
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  openEditTeammateDialog(activeLocalMenuEntry.profile.id);
                }}
              >
                <Pencil className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Edit
              </button>
              {activeLocalMenuEntry.profile.kind !== "main" ? (
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => {
                    const target = activeLocalMenuEntry.profile;
                    setMenu(null);
                    void updateTeammate(target.id, { pinned: !target.pinned }).catch(() => {});
                  }}
                >
                  {activeLocalMenuEntry.profile.pinned ? (
                    <PinOff className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  ) : (
                    <Pin className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  )}
                  {activeLocalMenuEntry.profile.pinned ? "Unpin from tiles" : "Pin to tiles"}
                </button>
              ) : null}
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry;
                  setMenu(null);
                  void markTeammateRead(target.profile.id, {
                    readAt: Date.now(),
                    markedUnread: !target.unread,
                  }).catch(() => {});
                }}
              >
                {activeLocalMenuEntry.unread ? (
                  <CheckCheck className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                ) : (
                  <CircleDot className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                )}
                {activeLocalMenuEntry.unread ? "Mark read" : "Mark unread"}
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const id = activeLocalMenuEntry.profile.id;
                  const currentlyMuted = getTeammateNotificationLevel(id) === "muted";
                  setTeammateNotificationLevel(id, currentlyMuted ? "all" : "muted");
                  setMenu(null);
                }}
              >
                <BellOff className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                {getTeammateNotificationLevel(activeLocalMenuEntry.profile.id) === "muted"
                  ? "Unmute notifications"
                  : "Mute notifications"}
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  if (isTauri()) {
                    void invoke("crew_open_detached_window", {
                      targetKind: "teammate",
                      targetId: target.id,
                    }).catch(() => {});
                  } else {
                    openProfile(target.id);
                  }
                }}
              >
                <MessageSquare className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Open in new window
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  openTeammateSplitPane(target.id);
                }}
              >
                <DashboardSquare className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Open in split pane
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  void copyText(buildCrewDeepLink(target.id)).catch(() => {});
                }}
              >
                <Copy className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Copy link
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  void copyText(target.id).catch(() => {});
                }}
              >
                <Copy className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Copy ID
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  void copyText(exportTeammateTemplateJson(target)).catch(() => {});
                }}
              >
                <Copy className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                Export template JSON
              </button>
              {railPrefs.sort === "manual" ? (
                <>
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => {
                      const base =
                        manualOrder.length > 0
                          ? manualOrder
                          : state.profiles.map((p) => p.id);
                      const ensured = base.includes(activeLocalMenuEntry.profile.id)
                        ? base
                        : [...base, activeLocalMenuEntry.profile.id];
                      const next = moveManualRailId(ensured, activeLocalMenuEntry.profile.id, -1);
                      setManualOrder(next);
                      saveManualRailOrder(next);
                      setMenu(null);
                    }}
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => {
                      const base =
                        manualOrder.length > 0
                          ? manualOrder
                          : state.profiles.map((p) => p.id);
                      const ensured = base.includes(activeLocalMenuEntry.profile.id)
                        ? base
                        : [...base, activeLocalMenuEntry.profile.id];
                      const next = moveManualRailId(ensured, activeLocalMenuEntry.profile.id, 1);
                      setManualOrder(next);
                      saveManualRailOrder(next);
                      setMenu(null);
                    }}
                  >
                    Move down
                  </button>
                </>
              ) : null}
              {sidebarSections.map((sec) => {
                const inFolder = sec.teammateIds.includes(activeLocalMenuEntry.profile.id);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => {
                      const id = activeLocalMenuEntry.profile.id;
                      const next = sidebarSections.map((s) => {
                        if (s.id === sec.id) {
                          return {
                            ...s,
                            teammateIds: inFolder
                              ? s.teammateIds.filter((tid) => tid !== id)
                              : [...s.teammateIds, id],
                          };
                        }
                        return inFolder
                          ? s
                          : { ...s, teammateIds: s.teammateIds.filter((tid) => tid !== id) };
                      });
                      setSidebarSections(next);
                      saveSidebarSections(next);
                      setMenu(null);
                    }}
                  >
                    {inFolder ? `Remove from ${sec.name}` : `Move to ${sec.name}`}
                  </button>
                );
              })}
              {activeLocalMenuEntry.profile.kind !== "main" ? (
                <>
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => {
                      const sourceProfile = activeLocalMenuEntry.profile;
                      const draft = buildDuplicateTeammateDraft(
                        sourceProfile,
                        state.profiles.map((p) => p.name),
                      );
                      setMenu(null);
                      void createTeammate({
                        name: draft.name,
                        role: draft.role,
                        mascot: draft.mascot,
                        instructions: draft.instructions,
                        autonomy: draft.autonomy,
                        scope: draft.scope,
                        chatHarness: draft.chatModelSelection.harness,
                        chatModel: draft.chatModelSelection.model,
                        ...(draft.chatModelSelection.modelSettings
                          ? { chatModelSettings: draft.chatModelSelection.modelSettings }
                          : {}),
                        ...(draft.taskModelSelection
                          ? {
                              taskHarness: draft.taskModelSelection.harness,
                              taskModel: draft.taskModelSelection.model,
                              ...(draft.taskModelSelection.modelSettings
                                ? { taskModelSettings: draft.taskModelSelection.modelSettings }
                                : {}),
                            }
                          : {}),
                        pinned: draft.pinned,
                        pinnedSkills: draft.pinnedSkills,
                      })
                        .then(async (created) => {
                          if (!created?.id) return;
                          const [caps, usageRows] = await Promise.all([
                            loadTeammateCapabilities(sourceProfile.id).catch(() => null),
                            loadTeammateUsageSummaries(sourceProfile.id).catch(() => []),
                          ]);
                          if (caps) {
                            await saveTeammateCapabilities(created.id, caps).catch(() => {});
                          }
                          const budgetRow = usageRows[0];
                          if (budgetRow && budgetRow.dailyLimitUsd != null) {
                            await saveTeammateBudget({
                              teammateId: created.id,
                              dailyLimitUsd: budgetRow.dailyLimitUsd,
                              autoPause: budgetRow.autoPause,
                            }).catch(() => {});
                          }
                          if (draft.rules.length > 0 && created.sessionId) {
                            await copyTeammateApprovalRules({
                              targetTeammateId: created.id,
                              targetSessionId: created.sessionId,
                              harness:
                                created.chatModelSelection?.harness ||
                                draft.chatModelSelection.harness ||
                                "claude",
                              rules: draft.rules,
                              registerPendingCommand: (sessionId, requestId, command, harness) =>
                                invoke("teammates_register_pending_command", {
                                  sessionId,
                                  requestId,
                                  command,
                                  harness,
                                }),
                              addRuleForRequest: (teammateId, requestId, sessionId) =>
                                addApprovalRuleForRequest(teammateId, requestId, sessionId),
                              clearPendingCommand: (sessionId, requestId) =>
                                invoke("teammates_clear_pending_command", {
                                  sessionId,
                                  requestId,
                                }),
                            }).catch(() => {});
                          }
                        })
                        .catch(() => {});
                    }}
                  >
                    <Plus className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => {
                      const id = activeLocalMenuEntry.profile.id;
                      setMenu(null);
                      setHiddenIds(setTeammateHidden(id, true));
                    }}
                  >
                    <EyeOff className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                    Hide from rail
                  </button>
                </>
              ) : null}
              {activeLocalMenuEntry.status === "working" || activeLocalMenuEntry.status === "waiting" ? (
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => {
                    const target = activeLocalMenuEntry.profile;
                    setMenu(null);
                    onStopSession?.(target.sessionId);
                    getTeammateTurnBridge()?.stop(target.sessionId);
                    void setTeammateStatus(target.id, "paused").catch(() => {});
                  }}
                >
                  <Square className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  Stop
                </button>
              ) : activeLocalMenuEntry.status === "paused" ? (
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => {
                    const target = activeLocalMenuEntry.profile;
                    setMenu(null);
                    void setTeammateStatus(target.id, "idle").catch(() => {});
                  }}
                >
                  <Play className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
                  Resume
                </button>
              ) : null}
              {activeLocalMenuEntry.profile.kind !== "main" ? (
                <>
                  <div className="tm-menu__sep" />
                  <button
                    type="button"
                    className="tm-menu__item tm-menu__item--danger"
                    role="menuitem"
                    onClick={() => {
                      const target = activeLocalMenuEntry.profile;
                      setMenu(null);
                      setRemovingComputerId(null);
                      setRemoving(target);
                    }}
                  >
                    <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                    Remove
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </Popover>
      ) : null}

      {removing ? (
        <Modal onClose={() => { setRemoving(null); setRemovingComputerId(null); }} title={`Remove ${removing.name}?`} size="sm">
          <div className="tm flex flex-col gap-4 px-5 pb-5 pt-1 text-[13px] leading-relaxed">
            <p className="m-0 text-content-muted">
              Removes this teammate from your crew and stops its active turns and open tasks. Approval rules are deleted; chat history and files on disk are kept.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="tm-btn" onClick={() => { setRemoving(null); setRemovingComputerId(null); }}>Cancel</button>
              <button
                type="button"
                className="tm-btn tm-btn--danger"
                onClick={() => {
                  if (removingComputerId) {
                    const machineId = removingComputerId;
                    void remoteRequest(machineId, "teammates.remove", { id: removing.id })
                      .then(() => setRemoteRefresh((n) => n + 1))
                      .catch((err) => setRemoteError(remoteTeammateErrorMessage(err)));
                  } else {
                    const target = removing;
                    if (pendingDelete) {
                      pendingDelete.cancel();
                      void removeTeammate(pendingDelete.id).catch(() => {});
                    }
                    const scheduled = scheduleSoftDeleteTeammate(() => {
                      setPendingDelete(null);
                      void removeTeammate(target.id).catch(() => {});
                    }, 6000);
                    setPendingDelete({
                      id: target.id,
                      name: target.name,
                      cancel: scheduled.cancel,
                    });
                  }
                  setRemoving(null);
                  setRemovingComputerId(null);
                }}
              >
                Remove
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {channelDialogOpen ? (
        <ChannelCreateDialog
          onSaved={(ch) => openTeammateUi(`channel:${ch.channelId}`)}
          onClose={() => setChannelDialogOpen(false)}
        />
      ) : null}
      <TeammateUndoToast
        teammateName={pendingDelete?.name ?? null}
        onUndo={() => {
          pendingDelete?.cancel();
          setPendingDelete(null);
        }}
      />
    </section>
  );
}
