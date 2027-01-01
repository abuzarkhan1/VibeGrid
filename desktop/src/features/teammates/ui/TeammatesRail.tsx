import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import "../styles/crewRail.css";
import { crewRailGroups, crewRailEntries } from "../model/crewRail";
import { CrewRailSearch } from "./CrewRailSearch";
import { prefersReducedMotionNow } from "../kit/useReducedMotion";
import { Popover } from "../../../shared/ui/Popover";
import { Modal } from "../../../shared/ui/Modal";
import {
  BellOff,
  Bot,
  CheckCheck,
  ChevronRight,
  ListBullet,
  ListFilter,
  Settings,
  CircleDot,
  Copy,
  DashboardSquare,
  ExternalLink,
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
import {
  useRemoteMachines,
  remoteRequest,
} from "../../connections/model/connections";
import { Mascot } from "../kit/Mascot";
import { StatusGlyph } from "./CrewKit";
import { formatRelativeTime } from "../model/teammateThread.logic";
import { type TeammateListEntry } from "../model/unread.logic";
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
  loadPinnedOrder,
  reorderPinnedIds,
  savePinnedOrder,
} from "../model/railOrder";
import {
  getTeammateNotificationLevel,
  setTeammateNotificationLevel,
} from "../model/teammateNotifyPrefs";
import {
  archiveCrewChannel,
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
import { CREW_HQ_ID, CREW_WARROOM_ID } from "../model/crewIds";

type MenuState =
  | { kind: "element"; id: string; anchor: HTMLElement }
  | { kind: "point"; id: string; x: number; y: number }
  | null;

export function mcpServerConnected(status: string): boolean {
  if (
    /not connected|disconnected|failed|error|needs auth|✘|✗|✖|disabled/i.test(
      status,
    )
  ) {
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
  readonly onOpenSettingsSection?:
    ((section: SettingsSectionId) => void) | undefined;
  readonly onStopSession?: ((sessionId: string) => void) | undefined;
}) {
  const state = useTeammatesState();
  const { t } = useCrewText();
  const { machines } = useRemoteMachines(true);
  const [computerFilter, setComputerFilter] = useState<string>("local");
  const [remoteSnapshot, setRemoteSnapshot] =
    useState<TeammatesSnapshot | null>(null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteRefresh, setRemoteRefresh] = useState(0);
  const [remoteRowBusy, setRemoteRowBusy] = useState<string | null>(null);
  const [remoteWaitingCount, setRemoteWaitingCount] = useState<
    Record<string, number>
  >({});
  const [menu, setMenu] = useState<MenuState>(null);
  const [removing, setRemoving] = useState<TeammateProfile | null>(null);
  const [removingComputerId, setRemovingComputerId] = useState<string | null>(
    null,
  );
  const ensuredMainRef = useRef<Set<string>>(new Set());
  const [stopAllConfirm, setStopAllConfirm] = useState(false);
  const [stopAllAnchor, setStopAllAnchor] = useState<HTMLElement | null>(null);
  const [moreUnreads, setMoreUnreads] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [mcpSummary, setMcpSummary] = useState<{
    connected: number;
    total: number;
  }>(() => ({
    connected: 0,
    total: 0,
  }));
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const workspaceSearch = useRef<(() => void) | undefined>(undefined);
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [pinOrder, setPinOrder] = useState<string[]>(() => loadPinnedOrder());
  const [dragTileId, setDragTileId] = useState<string | null>(null);
  const [dropTileId, setDropTileId] = useState<string | null>(null);
  const [channels, setChannels] = useState<CrewChannelRecord[]>([]);
  const [channelDialogOpen, setChannelDialogOpen] = useState(false);
  const [railPrefs, setRailPrefs] = useState(() => loadRailPrefs());
  const [sidebarSections, setSidebarSections] = useState<CrewSidebarSection[]>(
    () => loadSidebarSections(),
  );
  const [manualOrder, setManualOrder] = useState<string[]>(() =>
    loadManualRailOrder(),
  );
  const [needsCollapsed,setNeedsCollapsed]=useState(false);
  const [renameFolder,setRenameFolder]=useState<string|null>(null);
  const [folderDrag,setFolderDrag]=useState<string|null>(null);
  const [folderDraftOpen, setFolderDraftOpen] = useState(false);
  const [folderDraftName, setFolderDraftName] = useState("");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() =>
    loadHiddenTeammateIds(),
  );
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
    return () =>
      window.removeEventListener(
        "vibegrid:crew-channels-changed",
        refreshChannels,
      );
  }, []);

  const mcpCwd = useMemo(() => {
    const active =
      state.profiles.find((p) => p.id === activeTeammateId) ??
      state.profiles.find(
        (p) => Array.isArray(p.scope.projects) && p.scope.projects.length > 0,
      );
    return active && Array.isArray(active.scope.projects)
      ? (active.scope.projects[0] ?? "")
      : "";
  }, [state.profiles, activeTeammateId]);

  useEffect(() => {
    const apply = (snap: ReturnType<typeof getCachedMcpSettings>) => {
      const servers = (snap?.servers ?? []).filter((s) => s.enabled !== false);
      const connected = servers.filter((s) =>
        mcpServerConnected(s.status),
      ).length;
      setMcpSummary({ connected, total: servers.length });
    };
    apply(getCachedMcpSettings(mcpCwd));
    const unsubscribe = subscribeMcpSettings(mcpCwd, apply);
    void loadMcpSettings(mcpCwd, false, { claudeHealth: true })
      .then(apply)
      .catch(() => undefined);
    const timer = setInterval(() => {
      if (document.hidden || !document.hasFocus()) return;
      void loadMcpSettings(mcpCwd, true, { claudeHealth: true })
        .then(apply)
        .catch(() => undefined);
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
        const snap = await remoteRequest<TeammatesSnapshot>(
          computerFilter,
          "teammates.snapshot",
          {},
        );
        if (cancelled) return;
        if (
          !snap.profiles?.some((p) => p.kind === "main") &&
          !ensuredMainRef.current.has(computerFilter)
        ) {
          ensuredMainRef.current.add(computerFilter);
          try {
            await remoteRequest(computerFilter, "teammates.ensure_main", {});
            if (cancelled) return;
            const refreshed = await remoteRequest<TeammatesSnapshot>(
              computerFilter,
              "teammates.snapshot",
              {},
            );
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
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15_000);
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
            const snap = await remoteRequest<TeammatesSnapshot>(
              m.id,
              "teammates.snapshot",
              {},
            );
            const count = (snap.profiles ?? []).filter(
              (p) => p.status === "waiting",
            ).length;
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
    const timer = setInterval(() => {
      if (!document.hidden) refreshCounts();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [machines]);

  const entries = useMemo(() => {
    return crewRailEntries(state,sessions,now);
  }, [state.profiles, state.tasks, state.delegations, sessions, now]);
  const byId = useMemo(
    () => new Map(entries.map((e) => [e.profile.id, e])),
    [entries],
  );

  useEffect(() => {
    const search = (event: Event) => {
      if (
        computerFilter !== "local" ||
        !scrollerRef.current?.getClientRects().length ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      workspaceSearch.current = (event as CustomEvent<() => void>).detail;
      setFilterAnchor(null);
      setMenu(null);
      setPaletteOpen(true);
    };
    window.addEventListener("vibegrid:crew-search", search);
    return () => window.removeEventListener("vibegrid:crew-search", search);
  }, [computerFilter]);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const layout = useMemo(
    () =>
      crewRailGroups(entries, {
        ...railPrefs,
        sections: sidebarSections,
        hiddenIds,
        manualOrder,
        pinOrder,
        query: searchQuery,
        pendingId: pendingDelete?.id,
      }),
    [
      railPrefs,
      entries,
      sidebarSections,
      hiddenIds,
      manualOrder,
      pinOrder,
      searchQuery,
      pendingDelete?.id,
    ],
  );
  const { sections: folderGroups, ungrouped } = layout;
  const updatePrefs = (patch: Partial<typeof railPrefs>) => {
    const next = { ...railPrefs, ...patch };
    setRailPrefs(next);
    saveRailPrefs(next);
  };
  const waitingTotal = useMemo(
    () => entries.filter((e) => e.status === "waiting").length,
    [entries],
  );
  const workingTotal = useMemo(
    () => entries.filter((e) => e.status === "working").length,
    [entries],
  );
  const anyActive =
    hasActiveTeammateWork(state) || entries.some((e) => e.status === "working");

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
      if (rect.top >= rootRect.bottom - 12 || rect.bottom > rootRect.bottom + 4)
        below = true;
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
      if (
        task.workerSessionId &&
        ["working", "starting", "waiting", "queued"].includes(task.state)
      ) {
        bridge?.stop(task.workerSessionId);
        onStopSession?.(task.workerSessionId);
      }
    }
    try {
      await stopAllTeammates();
    } catch {}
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

  const runRemoteProfileAction = async (
    profile: TeammateProfile,
    action: string,
  ) => {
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
        await remoteRequest(machineId, "teammates.set_status", {
          id: profile.id,
          status: "paused",
        });
      } else if (action === "resume") {
        await remoteRequest(machineId, "teammates.set_status", {
          id: profile.id,
          status: "idle",
        });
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
      ? (entries.find((entry) => entry.profile.id === menu.id) ?? null)
      : null;

  const renderRow = (entry: TeammateListEntry) => {
    const { profile } = entry;
    const active = activeTeammateId === profile.id;
    const activity = byId.get(profile.id);
    const line = activity?.line || entry.preview;

    return (
      <div key={profile.id} className="tm-row-wrap">
        <button
          type="button"
          data-teammate-row={profile.id}
          draggable={!layout.pinned.includes(entry)}
          onDragStart={e=>{if(!layout.pinned.includes(entry)){setDragTileId(profile.id);e.dataTransfer.setData("application/x-crew-mate",profile.id);}}}
          onDragEnd={()=>setDragTileId(null)}
          data-unread={entry.unread ? "true" : "false"}
          className="tm-row"
          data-active={active ? "true" : "false"}
          title={profile.name + " · " + line}
          aria-current={active ? "page" : undefined}
          data-status={entry.status}
          onKeyDown={(e) => {
            if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
              e.preventDefault();
              setMenu({
                kind: "element",
                id: profile.id,
                anchor: e.currentTarget,
              });
            }
          }}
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
            size={34}
            mood={activity?.mood}
            seed={profile.id}
          />
          <span className="tm-row__main">
            <span className="tm-row__top">
              <span className="tm-row__name">
                {profile.name}
                {profile.kind === "main" ? (
                  <Star
                    className="crew-row-pin"
                    aria-label="Lead coordinator"
                  />
                ) : profile.pinned ? (
                  <Pin className="crew-row-pin" aria-label="Pinned" />
                ) : null}
              </span>
              <span className="tm-row__time">
                {formatRelativeTime(entry.activityAt, now)}
              </span>
            </span>
            <span className="tm-row__bottom">
              <span
                className={`tm-row__preview${entry.waitingLine ? " tm-row__preview--waiting" : ""}`}
              >
                <span className="sr-only">{entry.status} </span>
                {line}
              </span>
              <span className="tm-row__dots">
                {entry.status === "working" ? (
                  <StatusGlyph status="working" />
                ) : null}
                {entry.status === "waiting" ? (
                  <StatusGlyph status="needs" />
                ) : entry.unreadCount > 0 ? (
                  <span
                    className="tm-unread-badge"
                    aria-label={`${entry.unreadCount} unread`}
                  >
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
          aria-haspopup="menu"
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

  const remoteProfiles =
    computerFilter === "local" ? [] : (remoteSnapshot?.profiles ?? []);
  const remoteAnyActive = remoteProfiles.some(
    (p) => p.status === "working" || p.status === "waiting",
  );

  const renderRemoteRow = (p: TeammateProfile) => {
    const menuKey = `remote:${p.id}`;
    const isMain = p.kind === "main";
    return (
      <div
        key={p.id}
        className="tm-row-wrap"
        data-remote-busy={remoteRowBusy === p.id ? "true" : "false"}
      >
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
            mood={
              p.status === "waiting"
                ? "waiting"
                : p.status === "working"
                  ? "working"
                  : "idle"
            }
            still={false}
          />
          <span className="tm-row__main">
            <span className="tm-row__top">
              <span className="tm-row__name">{p.name}</span>
              <span className="tm-row__time">
                {formatRelativeTime(p.updatedAt, now)}
              </span>
            </span>
            <span className="tm-row__bottom">
              <span
                className={`tm-row__preview${p.status === "waiting" ? " tm-row__preview--waiting" : ""}`}
              >
                {p.status === "working"
                  ? "Working on the remote computer…"
                  : p.role || p.status}
              </span>
              <span className="tm-row__dots">
                {p.status === "working" ? (
                  <StatusGlyph status="working" />
                ) : p.status === "waiting" ? (
                  <StatusGlyph status="needs" />
                ) : p.markedUnread ? (
                  <span className="tm-dot tm-dot--unread" />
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
            anchor={
              menu.kind === "element" ? menu.anchor : { x: menu.x, y: menu.y }
            }
            onDismiss={() => setMenu(null)}
            width={204}
            autoFocus
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="tm">
              <div
                className="tm-menu"
                role="menu"
                aria-label={`${p.name} remote actions`}
              >
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => void runRemoteProfileAction(p, "open")}
                >
                  <MessageSquare
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
                  Open
                </button>
                <button
                  type="button"
                  className="tm-menu__item"
                  role="menuitem"
                  onClick={() => void runRemoteProfileAction(p, "read")}
                >
                  {p.markedUnread ? (
                    <CheckCheck
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <CircleDot
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                  )}
                  {p.markedUnread ? "Mark read" : "Mark unread"}
                </button>
                {p.status === "working" || p.status === "waiting" ? (
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => void runRemoteProfileAction(p, "stop")}
                  >
                    <Square
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                    Stop
                  </button>
                ) : p.status === "paused" ? (
                  <button
                    type="button"
                    className="tm-menu__item"
                    role="menuitem"
                    onClick={() => void runRemoteProfileAction(p, "resume")}
                  >
                    <Play
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                    Resume
                  </button>
                ) : null}
                {!isMain ? (
                  <>
                    <div className="tm-menu__sep" />
                    <button
                      type="button"
                      className="tm-menu__item tm-menu__item--danger"
                      role="menuitem"
                      onClick={() => void runRemoteProfileAction(p, "remove")}
                    >
                      <Trash2
                        className="size-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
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
    <section
      aria-label="Crew"
      className="tm tm-rail crew-rail"
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          !(event.target instanceof HTMLElement) ||
          !event.target.matches(".tm-row, .tm-rail-nav__btn")
        )
          return;
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
          return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            ".tm-row, .tm-rail-nav__btn",
          ),
        );
        const i = buttons.findIndex((button) => button === event.target);
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (i + buttons.length + (event.key === "ArrowUp" ? -1 : 1)) %
                buttons.length;
        buttons[next]?.focus();
      }}
    >
      {paletteOpen ? (
        <CrewRailSearch
          entries={entries.filter(
            (e) =>
              !hiddenIds.has(e.profile.id) &&
              e.profile.id !== pendingDelete?.id,
          )}
          channels={channels}
          tasks={state.tasks}
          workspaceSearch={workspaceSearch.current}
          onProfile={openProfile}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}
      <div className="tm-rail__header">
        <h2 className="tm-rail__title">
          <Bot className="size-4 text-content-muted" strokeWidth={1.75} />
          Crew
        </h2>
        <div className="flex items-center gap-0.5">
          {computerFilter === "local" && (
            <button
              type="button"
              className="tm-icon-btn"
              aria-label="Search Crew"
              title="Search Crew"
              onClick={() => setPaletteOpen(true)}
            >
              <Search className="size-3.5" />
            </button>
          )}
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

      {computerFilter === "local" && (workingTotal || waitingTotal) ? (
        <div className="crew-rail-summary" role="status">
          {workingTotal} working · {waitingTotal} waiting
        </div>
      ) : null}
      {computerFilter === "local" && searchOpen ? (
        <div className="px-2.5 pb-1.5">
          <div className="tm-lib-search h-8">
            <Search className="size-3.5 shrink-0 text-content-muted" />
            <input
              type="search"
              value={searchQuery}
              autoFocus
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setSearchOpen(false);
                  setSearchQuery("");
                }
              }}
              placeholder="Filter crew…"
              aria-label="Filter crew"
            />
            {searchOpen ? (
              <button
                type="button"
                className="tm-icon-btn size-5"
                aria-label="Clear filter"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery("");
                }}
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className="tm-rail__scroll"
        ref={scrollerRef}
        onScroll={checkMoreUnreads}
      >
        {computerFilter === "local" ? (
          <div
            className="tm-rail-nav"
            role="navigation"
            aria-label="Crew views"
          >
            <button
              type="button"
              className="tm-rail-nav__btn"
              data-active={activeTeammateId === CREW_HQ_ID ? "true" : "false"}
              onClick={() => openTeammateUi(CREW_HQ_ID)}
            >
              <DashboardSquare className="size-3.5 shrink-0 text-content-muted" />
              <span className="min-w-0 flex-1 truncate">Mission Control</span>
              {waitingTotal > 0 ? (
                <span className="tm-unread-badge tm-unread-badge--waiting">
                  {waitingTotal}
                </span>
              ) : workingTotal > 0 ? (
                <StatusGlyph status="working" />
              ) : null}
            </button>
            <button
              type="button"
              className="tm-rail-nav__btn"
              data-active={activeTeammateId === "crew:tasks"}
              onClick={() => openTeammateUi("crew:tasks")}
            >
              <ListBullet className="size-3.5 text-content-muted" /> Tasks
            </button>
            <button
              type="button"
              className="tm-rail-nav__btn"
              data-active={activeTeammateId === "crew:playbooks"}
              onClick={() => openTeammateUi("crew:playbooks")}
            >
              <Play className="size-3.5 text-content-muted" /> Playbooks
            </button>
            <div className="crew-rail-heading">
              Channels
              <button
                type="button"
                className="tm-icon-btn"
                title={t("crew.rail.newChannel")}
                aria-label={t("crew.rail.newChannel")}
                onClick={() => setChannelDialogOpen(true)}
              >
                <Plus className="size-3.5" />
              </button>
            </div>
            <button
              type="button"
              className="tm-rail-nav__btn"
              data-active={
                activeTeammateId === CREW_WARROOM_ID ? "true" : "false"
              }
              onClick={() => openTeammateUi(CREW_WARROOM_ID)}
            >
              <MessageMultiple className="size-3.5 shrink-0 text-content-muted" />
              <span className="min-w-0 flex-1 truncate">#crew War Room</span>
            </button>
            {channels.some(c=>c.archivedAt) && <details className="px-2 text-xs text-content-muted">
              <summary className="cursor-pointer">Archived channels</summary>
              {channels.filter(c=>c.archivedAt).map(c=><button key={c.channelId} type="button" className="tm-rail-nav__btn" onClick={()=>void archiveCrewChannel(c.channelId,false).then(()=>openTeammateUi("channel:"+c.channelId))}>Restore #{c.name}</button>)}
            </details>}
            {channels
              .filter((c) => c.channelId !== "crew" && !c.archivedAt)
              .map((ch) => (
                <div className="flex items-center" key={ch.channelId}>
                <button
                  type="button"
                  className="tm-rail-nav__btn"
                  data-active={
                    activeTeammateId === `channel:${ch.channelId}`
                      ? "true"
                      : "false"
                  }
                  onClick={() => openTeammateUi(`channel:${ch.channelId}`)}
                >
                  <MessageMultiple className="size-3.5 shrink-0 text-content-muted" />
                  <span className="min-w-0 flex-1 truncate">#{ch.name}</span>
                </button>
                {isTauri() && <button type="button" className="tm-icon-btn" title={`Open #${ch.name} in a window`} aria-label={`Open #${ch.name} in a window`} onClick={()=>void invoke("crew_open_detached_window",{targetKind:"channel",targetId:ch.channelId}).catch(err=>window.alert(String(err)))}><ExternalLink className="size-3" /></button>}
                </div>
              ))}
          </div>
        ) : null}

        {computerFilter === "local" ? (
          <div className="flex flex-col gap-1 px-2">
            <div className="crew-rail-heading">
              Teammates
              <button
                type="button"
                className="tm-icon-btn crew-rail-filter"
                aria-expanded={!!filterAnchor}
                aria-label="Filter and sort teammates"
                title="Filter and sort teammates"
                onClick={(event) =>
                  setFilterAnchor(filterAnchor ? null : event.currentTarget)
                }
              >
                {railPrefs.filter !== "all" &&
                  t(`crew.filter.${railPrefs.filter}`)}
                <ListFilter className="size-3.5" />
              </button>
            </div>
            {filterAnchor && (
              <Popover
                anchor={filterAnchor}
                width={224}
                align="end"
                onDismiss={() => setFilterAnchor(null)}
              >
                <div className="tm crew-rail-options">
                  <div role="group" aria-label="Filter teammates">
                    {(["all", "waiting", "working", "unread"] as const).map(
                      (filter) => (
                        <button
                          type="button"
                          key={filter}
                          aria-pressed={railPrefs.filter === filter}
                          onClick={() => {
                            updatePrefs({ filter });
                            setFilterAnchor(null);
                          }}
                        >
                          {t(`crew.filter.${filter}`)}
                        </button>
                      ),
                    )}
                  </div>
                  <label>
                    Sort by
                    <select
                      aria-label="Sort teammates"
                      value={railPrefs.sort}
                      onChange={(e) =>
                        updatePrefs({ sort: e.target.value as RailSort })
                      }
                    >
                      <option value="recent">Recent</option>
                      <option value="name">Name</option>
                      <option value="manual">Manual</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="tm-menu__item"
                    onClick={() => {
                      setFilterAnchor(null);
                      setSearchOpen(true);
                    }}
                  >
                    <Search className="size-3.5" />
                    Filter by text
                  </button>
                  <button
                    type="button"
                    className="tm-menu__item"
                    onClick={() => {
                      setFilterAnchor(null);
                      setFolderDraftOpen(true);
                    }}
                  >
                    <Plus className="size-3.5" />
                    {t("crew.rail.newFolder")}
                  </button>
                </div>
              </Popover>
            )}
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
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setFolderDraftOpen(false);
                  }}
                  className="tm-input h-6 flex-1 text-[11px]"
                  placeholder="Folder name…"
                  value={folderDraftName}
                  onChange={(e) => setFolderDraftName(e.target.value)}
                />
                <button
                  type="submit"
                  className="tm-btn tm-btn--sm tm-btn--primary"
                >
                  Add
                </button>
              </form>
            ) : null}
          </div>
        ) : null}

        {machines.length > 0 ? (
          <div
            className="tm-rail__computers"
            role="group"
            aria-label="Computer filter"
          >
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
                {remoteWaitingCount[m.id] ? (
                  <span className="tm-dot tm-dot--waiting" />
                ) : null}
                <span className="max-w-32 truncate">{m.name}</span>
              </button>
            ))}
          </div>
        ) : null}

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
              <div
                className="tm-banner mx-2 mb-2 flex flex-col items-start gap-2"
                role="alert"
              >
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
                  {remoteSnapshot
                    ? "No teammates on this computer yet."
                    : "Connecting to remote computer…"}
                </p>
              ) : null
            ) : (
              remoteProfiles.map(renderRemoteRow)
            )}
          </div>
        ) : (
          <>
            {layout.waiting.length > 0 && (
              <div role="group" aria-label={t("crew.hq.needsYou")}>
                <button type="button" className="tm-section-label tm-section-label--needs" aria-expanded={!needsCollapsed} onClick={()=>setNeedsCollapsed(v=>!v)}>
                  <span className="inline-flex items-center gap-1">
                    <ChevronRight className="crew-chevron size-3" />
                    {t("crew.hq.needsYou")}
                    <span className="crew-count">{layout.waiting.length}</span>
                  </span>
                </button>
                {(!needsCollapsed || searchQuery) && layout.waiting.map(renderRow)}
              </div>
            )}
            {layout.pinned.length > 0 && (
              <div role="group" aria-label="Pinned teammates">
                {layout.waiting.length > 0 ? (
                  <div className="tm-section-label">Pinned</div>
                ) : null}
                {layout.pinned.map((entry) => (
                  <div
                    key={entry.profile.id}
                    data-drop-target={
                      dropTileId === entry.profile.id &&
                      dragTileId !== entry.profile.id
                    }
                    draggable
                    onDragStart={(e) => {
                      setDragTileId(entry.profile.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", entry.profile.id);
                    }}
                    onDragOver={(e) => {
                      if (!dragTileId || dragTileId === entry.profile.id)
                        return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dropTileId !== entry.profile.id)
                        setDropTileId(entry.profile.id);
                    }}
                    onDragLeave={() => {
                      if (dropTileId === entry.profile.id) setDropTileId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from =
                        dragTileId || e.dataTransfer.getData("text/plain");
                      setDragTileId(null);
                      setDropTileId(null);
                      if (!from || from === entry.profile.id) return;
                      const currentIds = layout.pinIds;
                      const nextOrder = reorderPinnedIds(
                        currentIds,
                        from,
                        entry.profile.id,
                      );
                      setPinOrder(nextOrder);
                      savePinnedOrder(nextOrder);
                    }}
                    onDragEnd={() => {
                      setDragTileId(null);
                      setDropTileId(null);
                    }}
                  >
                    {renderRow(entry)}
                  </div>
                ))}
              </div>
            )}
            {entries.length === 1 &&
              layout.pinned.length === 1 &&
              railPrefs.filter === "all" &&
              !searchQuery && (
                <button
                  type="button"
                  className="tm-menu__item"
                  onClick={() => openNewTeammateDialog()}
                >
                  <Plus className="size-3.5" /> New teammate
                </button>
              )}
            {entries.length > 0 &&
              !layout.pinned.length &&
              !layout.waiting.length &&
              !ungrouped.length &&
              !folderGroups.some((group) => group.items.length) &&
              (searchQuery || railPrefs.filter !== "all") && (
                <div className="px-4 py-2 text-xs text-content-muted">
                  No matching teammates.
                  <button
                    type="button"
                    className="ml-1 underline"
                    onClick={() => {
                      setSearchOpen(false);
                      setSearchQuery("");
                      updatePrefs({ filter: "all" });
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              )}
            {folderGroups.map(({ section, items }) => (
              <div
                key={section.id}
                role="group"
                aria-label={section.name}
                data-crew-folder={section.id}
                onDragOver={e=>{if(dragTileId||folderDrag)e.preventDefault();}}
                onDrop={e=>{
                  if(folderDrag){
                    e.preventDefault();
                    const next=[...sidebarSections];
                    const from=next.findIndex(s=>s.id===folderDrag),to=next.findIndex(s=>s.id===section.id);
                    if(from>=0 && to>=0){next.splice(to,0,next.splice(from,1)[0]!);setSidebarSections(next);saveSidebarSections(next);}
                    setFolderDrag(null);return;
                  }
                  if(!dragTileId)return;
                  e.preventDefault();
                  const next=sidebarSections.map(s=>({...s,teammateIds:s.id===section.id?[...new Set([...s.teammateIds,dragTileId])]:s.teammateIds.filter(id=>id!==dragTileId)}));
                  setSidebarSections(next); saveSidebarSections(next);setDragTileId(null);
                }}
              >
                <div className="flex items-center justify-between pr-2">
                  <button
                    type="button"
                    draggable
                    onDragStart={e=>{setFolderDrag(section.id);e.dataTransfer.setData("application/x-crew-folder",section.id);}}
                    onDragEnd={()=>setFolderDrag(null)}
                    aria-expanded={!section.collapsed}
                    className="tm-section-label flex flex-1 items-center gap-1 text-left"
                    onClick={() => {
                      const next = sidebarSections.map((s) =>
                        s.id === section.id
                          ? { ...s, collapsed: !s.collapsed }
                          : s,
                      );
                      setSidebarSections(next);
                      saveSidebarSections(next);
                    }}
                  >
                    <ChevronRight className="crew-chevron size-3" />
                    <span>{section.name}</span>
                    <span className="crew-count">{items.length}</span>
                  </button>
                  {renameFolder===section.id?<input autoFocus maxLength={64} className="tm-input min-w-0" aria-label="Folder name" defaultValue={section.name}
                     onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.currentTarget.value=section.name;setRenameFolder(null);}else if(e.key==="Enter")e.currentTarget.blur();}}
                     onBlur={e=>{const name=e.target.value.trim();setRenameFolder(null);if(!name||name===section.name)return;
                      const next=sidebarSections.map(s=>s.id===section.id?{...s,name}:s);
                      setSidebarSections(next);saveSidebarSections(next);}}/>:
                    <button type="button" aria-label={`Rename folder ${section.name}`} className="tm-icon-btn" onClick={()=>setRenameFolder(section.id)}><Pencil className="size-3" /></button>}
                  <button
                    type="button"
                    className="text-[10.5px] text-content-muted hover:text-danger-fg"
                    aria-label={`Remove folder ${section.name}`}
                    onClick={() => {
                      const next = sidebarSections.filter(
                        (s) => s.id !== section.id,
                      );
                      setSidebarSections(next);
                      saveSidebarSections(next);
                    }}
                  >
                    <X className="size-3" />
                  </button>
                </div>
                {!section.collapsed || searchQuery
                  ? items.map(renderRow)
                  : null}
              </div>
            ))}
            {dragTileId && <div className="rounded border border-dashed p-2 text-xs" onDragOver={e=>e.preventDefault()} onDrop={e=>{
              e.preventDefault();const next=sidebarSections.map(s=>({...s,teammateIds:s.teammateIds.filter(id=>id!==dragTileId)}));
              setSidebarSections(next);saveSidebarSections(next);setDragTileId(null);
            }}>Move out of folders</div>}
            {ungrouped.length > 0 ? (
              <div role="group" aria-label="My crew">
                {layout.waiting.length > 0 || folderGroups.length > 0 ? (
                  <div className="tm-section-label">My crew</div>
                ) : null}
                {ungrouped.map(renderRow)}
              </div>
            ) : null}

            {layout.hidden.length > 0 ? (
              <div className="px-2 pt-2">
                <button
                  type="button"
                  aria-expanded={showHidden}
                  className="tm-section-label flex w-full items-center justify-between text-left"
                  onClick={() => setShowHidden((v) => !v)}
                >
                  <span>
                    {t("crew.rail.hidden", {
                      count: layout.hidden.length,
                    })}
                  </span>
                </button>
                {showHidden
                  ? layout.hidden.map((entry) => (
                      <div
                        key={entry.profile.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 text-[12px]"
                      >
                        <span className="truncate text-content-muted">
                          {entry.profile.name}
                        </span>
                        <button
                          type="button"
                          className="tm-btn tm-btn--sm tm-btn--ghost"
                          onClick={() =>
                            setHiddenIds(
                              setTeammateHidden(entry.profile.id, false),
                            )
                          }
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
              const nodes = Array.from(
                root.querySelectorAll<HTMLElement>("[data-unread='true']"),
              );
              const target =
                nodes.find(
                  (n) => n.getBoundingClientRect().bottom > rootRect.bottom - 4,
                ) ?? nodes[0];
              target?.scrollIntoView({
                behavior: prefersReducedMotionNow() ? "instant" : "smooth",
                block: "center",
              });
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
            onClick={(e) => {
              setStopAllAnchor(e.currentTarget);
              setStopAllConfirm(true);
            }}
          >
            <Square className="size-3" />
            Stop all
          </button>
        ) : onOpenSettingsSection ? (
          <button
            className="tm-icon-btn"
            type="button"
            title="Crew settings"
            aria-label="Crew settings"
            onClick={() => onOpenSettingsSection("crew")}
          >
            <Settings className="size-3.5" />
          </button>
        ) : (
          <span />
        )}
        {stopAllConfirm && stopAllAnchor ? (
          <Popover
            anchor={stopAllAnchor}
            onDismiss={() => setStopAllConfirm(false)}
            width={248}
          >
            <div className="tm flex flex-col gap-3 p-3.5 text-xs leading-relaxed">
              <strong className="text-[12.5px]">Stop all teammate work?</strong>
              <span className="text-content-muted">
                Interrupts active chats, worker tasks and open hand-offs.
              </span>
              <div className="flex justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() => setStopAllConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--danger"
                  onClick={() => void runStopAll()}
                >
                  Stop all
                </button>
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
          anchor={
            menu.kind === "element" ? menu.anchor : { x: menu.x, y: menu.y }
          }
          onDismiss={() => setMenu(null)}
          width={204}
          autoFocus
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="tm">
            <div
              className="tm-menu"
              role="menu"
              aria-label={`${activeLocalMenuEntry.profile.name} actions`}
            >
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  openProfile(activeLocalMenuEntry.profile.id);
                }}
              >
                <MessageSquare
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                <Pencil
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                    void updateTeammate(target.id, {
                      pinned: !target.pinned,
                    }).catch(() => {});
                  }}
                >
                  {activeLocalMenuEntry.profile.pinned ? (
                    <PinOff
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                  ) : (
                    <Pin
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                  )}
                  {activeLocalMenuEntry.profile.pinned
                    ? "Unpin teammate"
                    : "Pin teammate"}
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
                  <CheckCheck
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
                ) : (
                  <CircleDot
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
                )}
                {activeLocalMenuEntry.unread ? "Mark read" : "Mark unread"}
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const id = activeLocalMenuEntry.profile.id;
                  const currentlyMuted =
                    getTeammateNotificationLevel(id) === "muted";
                  setTeammateNotificationLevel(
                    id,
                    currentlyMuted ? "all" : "muted",
                  );
                  setMenu(null);
                }}
              >
                <BellOff
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
                {getTeammateNotificationLevel(
                  activeLocalMenuEntry.profile.id,
                ) === "muted"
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
                <MessageSquare
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                <DashboardSquare
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                <Copy
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                <Copy
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
                Copy ID
              </button>
              <button
                type="button"
                className="tm-menu__item"
                role="menuitem"
                onClick={() => {
                  const target = activeLocalMenuEntry.profile;
                  setMenu(null);
                  void copyText(exportTeammateTemplateJson(target)).catch(
                    () => {},
                  );
                }}
              >
                <Copy
                  className="size-3.5 shrink-0 text-content-muted"
                  strokeWidth={1.75}
                />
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
                      const ensured = base.includes(
                        activeLocalMenuEntry.profile.id,
                      )
                        ? base
                        : [...base, activeLocalMenuEntry.profile.id];
                      const next = moveManualRailId(
                        ensured,
                        activeLocalMenuEntry.profile.id,
                        -1,
                      );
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
                      const ensured = base.includes(
                        activeLocalMenuEntry.profile.id,
                      )
                        ? base
                        : [...base, activeLocalMenuEntry.profile.id];
                      const next = moveManualRailId(
                        ensured,
                        activeLocalMenuEntry.profile.id,
                        1,
                      );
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
                const inFolder = sec.teammateIds.includes(
                  activeLocalMenuEntry.profile.id,
                );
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
                          : {
                              ...s,
                              teammateIds: s.teammateIds.filter(
                                (tid) => tid !== id,
                              ),
                            };
                      });
                      setSidebarSections(next);
                      saveSidebarSections(next);
                      setMenu(null);
                    }}
                  >
                    {inFolder
                      ? `Remove from ${sec.name}`
                      : `Move to ${sec.name}`}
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
                          ? {
                              chatModelSettings:
                                draft.chatModelSelection.modelSettings,
                            }
                          : {}),
                        ...(draft.taskModelSelection
                          ? {
                              taskHarness: draft.taskModelSelection.harness,
                              taskModel: draft.taskModelSelection.model,
                              ...(draft.taskModelSelection.modelSettings
                                ? {
                                    taskModelSettings:
                                      draft.taskModelSelection.modelSettings,
                                  }
                                : {}),
                            }
                          : {}),
                        pinned: draft.pinned,
                        pinnedSkills: draft.pinnedSkills,
                      })
                        .then(async (created) => {
                          if (!created?.id) return;
                          const [caps, usageRows] = await Promise.all([
                            loadTeammateCapabilities(sourceProfile.id).catch(
                              () => null,
                            ),
                            loadTeammateUsageSummaries(sourceProfile.id).catch(
                              () => [],
                            ),
                          ]);
                          if (caps) {
                            await saveTeammateCapabilities(
                              created.id,
                              caps,
                            ).catch(() => {});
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
                              registerPendingCommand: (
                                sessionId,
                                requestId,
                                command,
                                harness,
                              ) =>
                                invoke("teammates_register_pending_command", {
                                  sessionId,
                                  requestId,
                                  command,
                                  harness,
                                }),
                              addRuleForRequest: (
                                teammateId,
                                requestId,
                                sessionId,
                              ) =>
                                addApprovalRuleForRequest(
                                  teammateId,
                                  requestId,
                                  sessionId,
                                ),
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
                    <Plus
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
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
                    <EyeOff
                      className="size-3.5 shrink-0 text-content-muted"
                      strokeWidth={1.75}
                    />
                    Hide from rail
                  </button>
                </>
              ) : null}
              {activeLocalMenuEntry.status === "working" ||
              activeLocalMenuEntry.status === "waiting" ? (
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
                  <Square
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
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
                  <Play
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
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
        <Modal
          onClose={() => {
            setRemoving(null);
            setRemovingComputerId(null);
          }}
          title={`Remove ${removing.name}?`}
          size="sm"
        >
          <div className="tm flex flex-col gap-4 px-5 pb-5 pt-1 text-[13px] leading-relaxed">
            <p className="m-0 text-content-muted">
              Removes this teammate from your crew and stops its active turns
              and open tasks. Approval rules are deleted; chat history and files
              on disk are kept.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="tm-btn"
                onClick={() => {
                  setRemoving(null);
                  setRemovingComputerId(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--danger"
                onClick={() => {
                  if (removingComputerId) {
                    const machineId = removingComputerId;
                    void remoteRequest(machineId, "teammates.remove", {
                      id: removing.id,
                    })
                      .then(() => setRemoteRefresh((n) => n + 1))
                      .catch((err) =>
                        setRemoteError(remoteTeammateErrorMessage(err)),
                      );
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
