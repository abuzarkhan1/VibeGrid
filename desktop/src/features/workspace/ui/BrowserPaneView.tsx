import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  activeBrowserTab,
  browserPaneLabel,
  browserTabLabel,
  browserTabsToEvict,
  type BrowserPane,
  type BrowserTab,
  type BrowserTabPatch,
} from "../model/layout";
import {
  layoutTransitionActive,
  onLayoutTransitionEnd,
} from "../../../shared/lib/layoutTransition";
import {
  ArrowLeft,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  File,
  Globe,
  Loader,
  Lock,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Shield,
  ArrowUp,
  Wrench,
  X,
} from "../../../shared/ui/icons";
import {
  approveBrowserDownload,
  backBrowserPane,
  browserPageTools,
  browserSessionState,
  cancelBrowserDownload,
  closeBrowserPaneSurface,
  forwardBrowserPane,
  handBackBrowser,
  navigateBrowserPane,
  openBrowserPaneExternal,
  openBrowserPaneSurface,
  reloadBrowserPane,
  setBrowserAgentAccess,
  setBrowserBounds,
  setBrowserPageTools,
  setBrowserVisible,
  snapshotBrowserPaneUrl,
  subscribeBrowserDownload,
  subscribeBrowserPaneState,
  subscribeBrowserToolActivity,
  subscribeBrowserWebMcp,
  takeOverBrowser,
  type BrowserDownloadEvent,
  type BrowserPageToolsState,
  type PaneRect,
} from "../../../platform/tauri/browser";
import {
  collectBrowserAnnotations,
  startBrowserAnnotations,
  stopBrowserAnnotations,
} from "../../../platform/tauri/browserAnnotations";
import {
  acceptBrowserVaultCapture,
  browserVaultStatus,
  dismissBrowserVaultCapture,
  fillBrowserVaultLogin,
  onBrowserVaultOffer,
  type VaultLogin,
  type VaultOffer,
} from "../../../platform/tauri/browserVault";
import {
  addAnnotationDrafts,
  annotationDrafts,
  annotationMarkers,
  clearAnnotationDrafts,
  removeAnnotationDraft,
  subscribeAnnotationDrafts,
} from "../model/annotationDrafts";
import {
  annotationCountLabel,
  buildAnnotationPromptBlock,
} from "../model/browserAnnotations";
import {
  canSubmitAnnotations,
  submitAnnotationMessage,
} from "../../sessions/model/annotationSubmit";

const BACKGROUND_RESIDENT_LIMIT = 2;

type Props = {
  pane: BrowserPane;
  visible: boolean;
  focused: boolean;
  onFocus: (paneId: string) => void;
  onClose: (paneId: string) => void;
  onTabChange: (paneId: string, tabId: string, patch: BrowserTabPatch) => void;
  onAddTab: (paneId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onActivateTab: (paneId: string, tabId: string) => void;
};

type SurfaceProps = {
  tab: BrowserTab;
  ownerSessionId?: string;
  shown: boolean;
  settled: boolean;
  onTabChange: (tabId: string, patch: BrowserTabPatch) => void;
  onLoading: (tabId: string, loading: boolean) => void;
  onTool: (tabId: string, tool: string | null) => void;
  onError: (message: string) => void;
};

function rectOf(element: HTMLElement): PaneRect {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.max(0, Math.round(rect.left)),
    y: Math.max(0, Math.round(rect.top)),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
}

/**
 * One tab's native child webview. React draws nothing here — the page is a
 * Rust-owned view placed above this box — so each tab keeps its own view, its
 * own history and its own reports. Closing, evicting or unmounting the tab
 * destroys the view; an evicted tab restores from its last authoritative URL.
 */
function BrowserTabSurface({
  tab,
  ownerSessionId,
  shown,
  settled,
  onTabChange,
  onLoading,
  onTool,
  onError,
}: SurfaceProps) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  // Read once, at mount: a tab switch or a navigation must not recreate the
  // native view — its history, scroll position and form state live there.
  const initialOwnerRef = useRef(ownerSessionId ?? null);
  const initialUrlRef = useRef(tab.url || "about:blank");
  // Bounds may only be reported once the native view exists. A call that
  // arrives first is refused by Rust, and when that refusal was swallowed the
  // view kept whatever rect the pane had on the frame it opened — which is a
  // mid-animation width, since the pane animates in.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    let cancelled = false;
    void (async () => {
      try {
        await openBrowserPaneSurface(
          tab.id,
          initialOwnerRef.current,
          initialUrlRef.current,
          rectOf(element),
        );
        if (cancelled) return;
        // The native view is created visible, at whatever frame the pane had
        // at mount — a mid-slide one while the pane is entering, or above the
        // active tab for a background one. Hold it until the switch resolves.
        await setBrowserVisible(tab.id, false);
        if (cancelled) return;
        setReady(true);
      } catch (reason) {
        if (!cancelled) onError(String(reason));
      }
    })();
    return () => {
      cancelled = true;
      void closeBrowserPaneSurface(tab.id).catch(() => {});
    };
    // `tab.id` identifies the view; the owner and first url are fixed at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  useEffect(() => {
    const stop = subscribeBrowserPaneState((event) => {
      if (event.pane !== tab.id) return;
      if (event.url) onTabChange(tab.id, { url: event.url });
      if (event.title) onTabChange(tab.id, { title: event.title });
      if (typeof event.loading === "boolean") onLoading(tab.id, event.loading);
    });
    return stop;
  }, [tab.id, onTabChange, onLoading]);

  useEffect(() => {
    return subscribeBrowserToolActivity((event) => {
      if (event.pane !== tab.id) return;
      onTool(
        tab.id,
        event.active ? event.tool.replace(/^browser_/, "") : null,
      );
    });
  }, [tab.id, onTool]);

  // Bounds follow the frame: split, sash drag, window resize and scroll all
  // end in a different rect, and a native view cannot be positioned by CSS.
  useEffect(() => {
    if (!ready || !shown || !settled) return;
    const element = contentRef.current;
    if (!element) return;
    let cancelled = false;
    let frame = 0;
    const report = () => {
      frame = 0;
      const target = contentRef.current;
      if (!target) return;
      void setBrowserBounds(tab.id, rectOf(target)).catch((reason) =>
        cancelled ? undefined : onError(String(reason)),
      );
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(report);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    // Measure now, against the layout the view was actually created in, rather
    // than waiting for an observer tick that a settled pane never produces.
    report();
    return () => {
      cancelled = true;
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [tab.id, shown, ready, settled, onError]);

  // A native view cannot be z-ordered by CSS, so anything React must draw above
  // the page hides the view first and restores it as soon as the overlay
  // closes. This effect is declared after the bounds effect so the settled
  // rect is sent before the page is revealed.
  useEffect(() => {
    if (!ready) return;
    void setBrowserVisible(tab.id, shown && settled).catch(() => {});
  }, [tab.id, shown, ready, settled]);

  return (
    <div
      className={shown ? "absolute inset-0" : "absolute inset-0 hidden"}
      data-browser-surface={tab.id}
    >
      {/* The native webview is drawn over this box by Rust. */}
      <div
        ref={contentRef}
        className="relative h-full w-full"
        data-browser-content={tab.id}
      />
    </div>
  );
}

/**
 * Logins are matched by exact origin, so a page that is not http(s) — about:blank
 * included — has no page whose credentials could apply.
 */
function pageOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

function downloadOrigin(url: string): string {
  return pageOrigin(url) ?? "this page";
}

/**
 * Chrome around the native child webviews. React owns the tab strip and the
 * toolbar; the pages themselves are drawn by Rust above each tab's content
 * box, so every geometry change has to be reported or a view drifts away
 * from its frame.
 */
export function BrowserPaneView({
  pane,
  visible,
  focused,
  onFocus,
  onClose,
  onTabChange,
  onAddTab,
  onCloseTab,
  onActivateTab,
}: Props) {
  const accessRef = useRef<HTMLDivElement | null>(null);
  const accessButtonRef = useRef<HTMLButtonElement | null>(null);
  const vaultRef = useRef<HTMLDivElement | null>(null);
  const vaultButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeTab = activeBrowserTab(pane);
  const tabIdsRef = useRef(new Set(pane.tabs.map((tab) => tab.id)));
  tabIdsRef.current = new Set(pane.tabs.map((tab) => tab.id));
  const focusedRef = useRef(focused);
  const paneRef = useRef(pane);
  const recentTabIdsRef = useRef<string[]>([]);
  const snapshottingRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const [address, setAddress] = useState(
    activeTab.url === "about:blank" ? "" : activeTab.url,
  );
  const [editingAddress, setEditingAddress] = useState(false);
  const [access, setAccess] = useState(true);
  const [takenOver, setTakenOver] = useState(false);
  const [showAccess, setShowAccess] = useState(false);
  const [showVault, setShowVault] = useState(false);
  const [vaultLogins, setVaultLogins] = useState<VaultLogin[]>([]);
  const [vaultLocked, setVaultLocked] = useState(false);
  const [vaultOffer, setVaultOffer] = useState<VaultOffer | null>(null);
  const [pageTools, setPageTools] = useState<BrowserPageToolsState | null>(null);
  const [downloadRequests, setDownloadRequests] = useState<
    Record<string, BrowserDownloadEvent>
  >({});
  const [downloadNotices, setDownloadNotices] = useState<
    Record<string, BrowserDownloadEvent>
  >({});
  const [choosingDownload, setChoosingDownload] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Page state is per tab: the toolbar shows the active tab's, and a
  // background tab's events must never light up the visible controls.
  const [loadingByTab, setLoadingByTab] = useState<Record<string, boolean>>({});
  const [toolByTab, setToolByTab] = useState<Record<string, string | null>>({});
  const protectedTabIdsRef = useRef(new Set<string>());
  protectedTabIdsRef.current = new Set([
    ...Object.values(downloadRequests).map((request) => request.pane),
    ...Object.values(downloadNotices)
      .filter((notice) => notice.phase === "started")
      .map((notice) => notice.pane),
    ...Object.entries(toolByTab)
      .filter(([, tool]) => tool !== null)
      .map(([tabId]) => tabId),
  ]);
  // A pane enters with a slide. For its duration the content box is pinned to
  // its final size, so nothing the observers below watch ever changes: only
  // the frame's position moves. The views may be neither revealed nor placed
  // until that slide ends.
  const [settled, setSettled] = useState(false);

  focusedRef.current = focused;
  paneRef.current = pane;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // A pane enters with a slide. For its duration the pane's box moves but the
  // content pinned inside it keeps its final size, so no resize observer fires
  // and the only bounds a report could take would be a mid-slide one. The
  // shared layout transition is the signal that the frame is final.
  useEffect(() => {
    if (settled) return;
    if (!layoutTransitionActive()) {
      setSettled(true);
      return;
    }
    return onLayoutTransitionEnd(() => setSettled(true));
  }, [settled]);

  const handleTabChange = useCallback(
    (tabId: string, patch: BrowserTabPatch) => {
      onTabChange(pane.id, tabId, patch);
    },
    [onTabChange, pane.id],
  );

  const handleLoading = useCallback((tabId: string, loading: boolean) => {
    setLoadingByTab((previous) =>
      previous[tabId] === loading
        ? previous
        : { ...previous, [tabId]: loading },
    );
  }, []);

  const handleTool = useCallback((tabId: string, tool: string | null) => {
    setToolByTab((previous) =>
      previous[tabId] === tool ? previous : { ...previous, [tabId]: tool },
    );
  }, []);

  const handleError = useCallback((message: string) => {
    setError(message);
  }, []);

  const rememberTab = useCallback((tabId: string) => {
    recentTabIdsRef.current = [
      tabId,
      ...recentTabIdsRef.current.filter((id) => id !== tabId),
    ];
  }, []);

  useEffect(() => {
    rememberTab(activeTab.id);
    if (activeTab.evicted) {
      handleTabChange(activeTab.id, { evicted: false });
    }
  }, [activeTab.evicted, activeTab.id, handleTabChange, rememberTab]);

  // Escape and a pointer outside both close the popover, like every other
  // menu; focus returns to the trigger so the keyboard keeps its place.
  useEffect(() => {
    if (!showAccess) return;
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowAccess(false);
        accessButtonRef.current?.focus();
      }
    };
    const closeOutside = (event: PointerEvent) => {
      if (!accessRef.current?.contains(event.target as Node | null)) {
        setShowAccess(false);
      }
    };
    document.addEventListener("keydown", closeOnKey);
    document.addEventListener("pointerdown", closeOutside, true);
    return () => {
      document.removeEventListener("keydown", closeOnKey);
      document.removeEventListener("pointerdown", closeOutside, true);
    };
  }, [showAccess]);

  useEffect(() => {
    if (!showVault) return;
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowVault(false);
        vaultButtonRef.current?.focus();
      }
    };
    const closeOutside = (event: PointerEvent) => {
      if (!vaultRef.current?.contains(event.target as Node | null)) {
        setShowVault(false);
      }
    };
    document.addEventListener("keydown", closeOnKey);
    document.addEventListener("pointerdown", closeOutside, true);
    return () => {
      document.removeEventListener("keydown", closeOnKey);
      document.removeEventListener("pointerdown", closeOutside, true);
    };
  }, [showVault]);

  useEffect(() => {
    if (editingAddress) return;
    setAddress(activeTab.url === "about:blank" ? "" : activeTab.url);
  }, [activeTab.url, editingAddress]);

  const sessionId = pane.ownerSessionId;
  const refreshAccess = useCallback(() => {
    if (!sessionId) return;
    void browserSessionState(sessionId)
      .then((state) => {
        setAccess(state.access);
        setTakenOver(state.takenOver);
      })
      .catch(() => {});
  }, [sessionId]);

  useEffect(refreshAccess, [refreshAccess]);

  const refreshPageTools = useCallback(() => {
    void browserPageTools(activeTab.id)
      .then(setPageTools)
      .catch(() => {});
  }, [activeTab.id]);

  useEffect(() => {
    if (!showAccess) return;
    refreshPageTools();
  }, [showAccess, refreshPageTools]);

  useEffect(
    () =>
      subscribeBrowserWebMcp((event) => {
        if (event.pane === activeTab.id) setPageTools(event);
      }),
    [activeTab.id],
  );

  useEffect(
    () =>
      subscribeBrowserDownload((event) => {
        if (!tabIdsRef.current.has(event.pane)) return;
        if (event.phase === "requested") {
          setDownloadRequests((previous) => ({
            ...previous,
            [event.requestId]: event,
          }));
          setDownloadNotices((previous) => {
            if (!previous[event.pane]) return previous;
            const next = { ...previous };
            delete next[event.pane];
            return next;
          });
          return;
        }
        setDownloadRequests((previous) => {
          if (!previous[event.requestId]) return previous;
          const next = { ...previous };
          delete next[event.requestId];
          return next;
        });
        setChoosingDownload((current) =>
          current === event.requestId ? null : current,
        );
        setDownloadNotices((previous) => {
          const next = { ...previous };
          if (event.phase === "dismissed") delete next[event.pane];
          else next[event.pane] = event;
          return next;
        });
      }),
    [],
  );

  useEffect(() => {
    const ownedIds = new Set(pane.tabs.map((tab) => tab.id));
    const recent = recentTabIdsRef.current.filter((id) => ownedIds.has(id));
    const added = [...pane.tabs]
      .reverse()
      .map((tab) => tab.id)
      .filter((id) => !recent.includes(id));
    recentTabIdsRef.current = [
      pane.activeTabId,
      ...added.filter((id) => id !== pane.activeTabId),
      ...recent.filter((id) => id !== pane.activeTabId),
    ];

    const candidates = browserTabsToEvict(
      pane,
      recentTabIdsRef.current,
      BACKGROUND_RESIDENT_LIMIT,
      protectedTabIdsRef.current,
    );
    for (const tab of candidates) {
      if (snapshottingRef.current.has(tab.id)) continue;
      snapshottingRef.current.add(tab.id);
      void snapshotBrowserPaneUrl(tab.id)
        .then((url) => {
          if (!mountedRef.current) return;
          const current = paneRef.current;
          const currentIds = new Set(current.tabs.map((entry) => entry.id));
          const currentRecency = recentTabIdsRef.current.filter((id) =>
            currentIds.has(id),
          );
          const stillEligible = browserTabsToEvict(
            current,
            currentRecency,
            BACKGROUND_RESIDENT_LIMIT,
            protectedTabIdsRef.current,
          ).some((entry) => entry.id === tab.id);
          if (!stillEligible) return;
          handleTabChange(tab.id, { url, evicted: true });
        })
        .catch((reason) => {
          if (mountedRef.current) setError(String(reason));
        })
        .finally(() => {
          snapshottingRef.current.delete(tab.id);
        });
    }
  }, [downloadNotices, downloadRequests, handleTabChange, pane, toolByTab]);

  const run = useCallback((action: () => Promise<unknown>) => {
    void action().catch((reason) => setError(String(reason)));
  }, []);

  const saveDownload = (request: BrowserDownloadEvent) => {
    if (choosingDownload) return;
    setChoosingDownload(request.requestId);
    void approveBrowserDownload(request.requestId, request.pane)
      .catch((reason) => setError(String(reason)))
      .finally(() => {
        setChoosingDownload((current) =>
          current === request.requestId ? null : current,
        );
      });
  };

  const cancelDownload = (request: BrowserDownloadEvent) => {
    void cancelBrowserDownload(request.requestId, request.pane).catch((reason) =>
      setError(String(reason)),
    );
  };

  const submitAddress = () => {
    const value = address.trim();
    if (!value) return;
    setEditingAddress(false);
    const tabId = activeTab.id;
    run(async () => {
      const target = await navigateBrowserPane(tabId, value);
      setAddress(target);
      onTabChange(pane.id, tabId, { url: target });
      onFocus(pane.id);
    });
  };

  // The popover only ever offers credentials whose origin is exactly this
  // page's; the host re-checks that origin before it fills.
  const refreshVault = useCallback(() => {
    const origin = pageOrigin(activeTab.url);
    if (!origin) {
      setVaultLogins([]);
      return;
    }
    void browserVaultStatus()
      .then((snapshot) => {
        setVaultLocked(snapshot.protection.locked);
        setVaultLogins(
          snapshot.logins.filter((login) => login.origin === origin),
        );
      })
      .catch((reason) => setError(String(reason)));
  }, [activeTab.url]);

  const fillLogin = (login: VaultLogin) => {
    setShowVault(false);
    const tabId = activeTab.id;
    run(async () => {
      const report = await fillBrowserVaultLogin(tabId, login.id);
      if (!report.filledPassword) {
        setError("This page has no password field to fill.");
      }
    });
  };

  // A captured sign-in raises a save offer. The host names the pane (the tab
  // that submitted); the banner shows only for this pane's active tab, so a
  // background tab never lights up the visible chrome. The password stays in
  // the host — the offer carries origin and username only.
  useEffect(() => {
    return onBrowserVaultOffer((offer) => setVaultOffer(offer));
  }, []);

  const acceptOffer = () => {
    run(async () => {
      await acceptBrowserVaultCapture();
      setVaultOffer(null);
      refreshVault();
    });
  };

  const dismissOffer = () => {
    setVaultOffer(null);
    run(() => dismissBrowserVaultCapture());
  };

  // Element annotations: the picker lives in the page; this chrome toggles it
  // and polls the page's commit buffer. Polling re-installs the picker after a
  // navigation, so annotate mode survives moving around the site.
  const [annotating, setAnnotating] = useState(false);
  const annotatingRef = useRef(false);
  const [question, setQuestion] = useState("");
  const [annotateError, setAnnotateError] = useState(false);
  const captured = useSyncExternalStore(
    subscribeAnnotationDrafts,
    () => annotationDrafts(sessionId),
    () => annotationDrafts(sessionId),
  );
  const collected = useRef(false);

  const stopAnnotating = useCallback(() => {
    annotatingRef.current = false;
    setAnnotating(false);
    if (sessionId) void stopBrowserAnnotations(sessionId).catch(() => {});
  }, [sessionId]);

  const toggleAnnotating = useCallback(() => {
    if (!sessionId) return;
    if (annotating) {
      stopAnnotating();
      return;
    }
    setAnnotateError(false);
    void startBrowserAnnotations(sessionId)
      .then(() => {
        collected.current = false;
        annotatingRef.current = true;
        setAnnotating(true);
      })
      .catch(() => setAnnotateError(true));
  }, [annotating, sessionId, stopAnnotating]);

  useEffect(() => {
    if (!annotating || !sessionId) return;
    let cancelled = false;
    let inFlight = false;
    const poll = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      void collectBrowserAnnotations(sessionId, annotationMarkers(sessionId))
        .then((result) => {
          inFlight = false;
          if (cancelled) return;
          if (result.annotations.length > 0) {
            addAnnotationDrafts(sessionId, result.annotations);
          }
        })
        .catch(() => {
          inFlight = false;
        });
    }, 700);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [annotating, sessionId]);

  // Unmount while annotate mode is on must drop the in-page overlay too. A
  // plain close skips it: the stop command round-trips through the page, and
  // a close must not wait on the view it is about to destroy.
  useEffect(
    () => () => {
      if (annotatingRef.current && sessionId) {
        void stopBrowserAnnotations(sessionId).catch(() => {});
      }
    },
    [sessionId],
  );

  function sendAnnotations() {
    if (!sessionId || captured.length === 0) return;
    const block = buildAnnotationPromptBlock(captured, question);
    if (!block) return;
    if (!submitAnnotationMessage(sessionId, block)) {
      setAnnotateError(true);
      return;
    }
    clearAnnotationDrafts(sessionId);
    setQuestion("");
    stopAnnotating();
  }

  const chip = !sessionId
    ? null
    : takenOver
      ? "You have control"
      : access
        ? "Access on"
        : "Access off";

  const loading = loadingByTab[activeTab.id] ?? false;
  const agentTool = toolByTab[activeTab.id] ?? null;
  const activeDownloads = Object.values(downloadRequests).filter(
    (request) => request.pane === activeTab.id,
  );
  const downloadNotice = downloadNotices[activeTab.id] ?? null;

  const connection = activeTab.url.startsWith("https://")
    ? "secure"
    : activeTab.url.startsWith("http://")
      ? "insecure"
      : "none";
  const connectionLabel =
    connection === "secure"
      ? "Secure connection"
      : connection === "insecure"
        ? "Not secure (HTTP)"
        : "No page loaded";

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col bg-surface"
      onPointerDown={() => onFocus(pane.id)}
      title={browserPaneLabel(pane)}
      data-browser-pane={pane.id}
    >
      <div className="flex h-9 min-w-0 shrink-0 items-center gap-0.5 border-b border-stroke pl-1.5 pr-1.5">
        <div
          role="tablist"
          aria-label="Browser tabs"
          className="scrollbar-none flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overscroll-none"
        >
          {pane.tabs.map((tab) => {
            const active = tab.id === pane.activeTabId;
            const label = browserTabLabel(tab);
            return (
              <div
                key={tab.id}
                className="group relative flex h-full min-w-28 max-w-56 shrink items-center"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={label}
                  onClick={() => {
                    onFocus(pane.id);
                    if (!active) onActivateTab(pane.id, tab.id);
                  }}
                  className={`relative flex h-7.5 min-w-0 flex-1 items-center gap-1.5 self-center rounded-md px-2 pr-12 text-left text-[13px] ${
                    active
                      ? "bg-selection text-content"
                      : "text-content-muted hover:bg-content/5 hover:text-content"
                  }`}
                >
                  <Globe className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                </button>
                <button
                  type="button"
                  aria-label={`${tab.pinned ? "Unpin" : "Pin"} tab: ${label}`}
                  aria-pressed={tab.pinned ?? false}
                  title={tab.pinned ? "Unpin tab" : "Pin tab"}
                  onClick={() =>
                    onTabChange(pane.id, tab.id, { pinned: !tab.pinned })
                  }
                  className="absolute right-6 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-content/35 opacity-0 hover:bg-content/8 hover:text-content group-hover:opacity-100 focus:opacity-100"
                >
                  {tab.pinned ? (
                    <PinOff className="size-3" strokeWidth={1.75} />
                  ) : (
                    <Pin className="size-3" strokeWidth={1.75} />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close tab: ${label}`}
                  title="Close tab"
                  onClick={() => onCloseTab(pane.id, tab.id)}
                  className="absolute right-1 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-content/35 opacity-0 hover:bg-content/8 hover:text-content group-hover:opacity-100 focus:opacity-100"
                >
                  <X className="size-3" strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            aria-label="New browser tab"
            title="New tab"
            onClick={() => {
              onFocus(pane.id);
              onAddTab(pane.id);
            }}
            className="grid size-7 shrink-0 place-items-center rounded text-content/50 hover:bg-content/5 hover:text-content"
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div className="flex h-9 min-w-0 shrink-0 items-center gap-1 border-b border-stroke px-1.5">
        <button
          type="button"
          aria-label="Back"
          title="Back"
          className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
          onClick={() => run(() => backBrowserPane(activeTab.id))}
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Forward"
          title="Forward"
          className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
          onClick={() => run(() => forwardBrowserPane(activeTab.id))}
        >
          <ChevronRight className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Reload"
          title="Reload"
          aria-busy={loading}
          className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
          onClick={() => run(() => reloadBrowserPane(activeTab.id))}
        >
          {loading ? (
            <Loader className="size-3.5 animate-spin" strokeWidth={1.75} />
          ) : (
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
          )}
        </button>
        <div ref={vaultRef} className="relative shrink-0">
          <button
            ref={vaultButtonRef}
            type="button"
            aria-label="Saved logins"
            aria-haspopup="menu"
            aria-expanded={showVault}
            title="Saved logins"
            className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
            onClick={() => {
              setShowVault((open) => !open);
              refreshVault();
            }}
          >
            <Shield className="size-3.5" strokeWidth={1.75} />
          </button>
          {showVault ? (
            <div className="absolute left-0 top-8 z-20 w-56 rounded-lg border border-stroke bg-surface p-1 shadow-lg">
              {vaultLocked ? (
                <p className="px-2 py-1.5 text-[11px] text-content-muted">
                  Vault is locked. Unlock it in Settings.
                </p>
              ) : vaultLogins.length === 0 ? (
                <p className="px-2 py-1.5 text-[11px] text-content-muted">
                  No saved logins for this site.
                </p>
              ) : (
                vaultLogins.map((login) => (
                  <button
                    key={login.id}
                    type="button"
                    className="block w-full truncate rounded px-2 py-1.5 text-left text-[12px] text-content hover:bg-content/5"
                    onClick={() => fillLogin(login)}
                  >
                    {login.username}
                    {login.label ? ` · ${login.label}` : ""}
                  </button>
                ))
              )}
            </div>
          ) : null}
        </div>
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-stroke/60 px-2">
          <span
            role="img"
            aria-label={connectionLabel}
            title={connectionLabel}
            data-connection={connection}
            className={`grid size-3 shrink-0 place-items-center ${
              connection === "insecure" ? "text-state-waiting-fg" : "text-content/40"
            }`}
          >
            {connection === "secure" ? (
              <Lock className="size-3" strokeWidth={1.75} />
            ) : connection === "insecure" ? (
              <CircleAlert className="size-3" strokeWidth={1.75} />
            ) : (
              <Globe className="size-3" strokeWidth={1.75} />
            )}
          </span>
          <input
            aria-label="Address"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
            placeholder="Enter a URL or search"
            spellCheck={false}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onFocus={() => {
              setEditingAddress(true);
              onFocus(pane.id);
            }}
            onBlur={() => setEditingAddress(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submitAddress();
              }
              if (event.key === "Escape") {
                setEditingAddress(false);
                setAddress(
                  activeTab.url === "about:blank" ? "" : activeTab.url,
                );
                event.currentTarget.blur();
              }
            }}
          />
        </div>
        {agentTool ? (
          <span
            data-agent-activity={agentTool}
            title={`Agent is running browser_${agentTool}`}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md bg-state-working/15 px-2 text-[11px] text-state-working"
          >
            <Loader className="size-3 animate-spin" strokeWidth={1.75} />
            Agent · {agentTool}
          </span>
        ) : null}
        {chip ? (
          <div ref={accessRef} className="relative shrink-0">
            <button
              ref={accessButtonRef}
              type="button"
              aria-label="Browser access"
              aria-haspopup="menu"
              aria-expanded={showAccess}
              title={chip}
              className={`flex h-7 items-center gap-1 rounded-md px-2 text-[11px] ${
                takenOver
                  ? "bg-state-waiting/15 text-state-waiting-fg"
                  : access
                    ? "text-content/60 hover:bg-content/5"
                    : "text-content-muted hover:bg-content/5"
              }`}
              onClick={() => {
                setShowAccess((open) => !open);
                refreshAccess();
              }}
            >
              <Globe className="size-3.5" strokeWidth={1.75} />
              {chip}
            </button>
            {showAccess ? (
              <div className="absolute right-0 top-8 z-20 w-72 rounded-lg border border-stroke bg-surface p-2 shadow-lg">
                <p className="px-1 pb-2 text-[11px] text-content-muted">
                  Applies to every browser pane in this session.
                </p>
                {takenOver ? (
                  <button
                    type="button"
                    className="w-full rounded px-2 py-1.5 text-left text-[12px] text-content hover:bg-content/5"
                    onClick={() => {
                      setShowAccess(false);
                      run(async () => {
                        await handBackBrowser(sessionId ?? "");
                        setTakenOver(false);
                      });
                    }}
                  >
                    Hand back to the agent
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1.5 text-left text-[12px] text-content hover:bg-content/5"
                      onClick={() => {
                        setShowAccess(false);
                        run(async () => {
                          await takeOverBrowser(sessionId ?? "");
                          setTakenOver(true);
                        });
                      }}
                    >
                      Take over control
                    </button>
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1.5 text-left text-[12px] text-content hover:bg-content/5"
                      onClick={() => {
                        run(async () => {
                          await setBrowserAgentAccess(sessionId ?? "", !access);
                          setAccess(!access);
                        });
                      }}
                    >
                      {access ? "Turn agent access off" : "Turn agent access on"}
                    </button>
                  </>
                )}
                <div
                  data-browser-page-tools={activeTab.id}
                  className="mt-2 border-t border-stroke pt-2"
                >
                  <div className="flex min-w-0 items-center gap-1.5 px-1 pb-1">
                    <Wrench className="size-3 shrink-0 text-content/40" strokeWidth={1.75} />
                    <p className="min-w-0 flex-1 truncate text-[11px] text-content/65">
                      Page tools
                      {pageTools?.origin ? (
                        <span className="text-content-muted"> · {pageTools.origin}</span>
                      ) : null}
                    </p>
                    <span className="shrink-0 text-[11px] text-content/40">
                      {pageTools ? pageTools.tools.length : "—"}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-pressed={pageTools?.enabled ?? false}
                    disabled={!pageTools}
                    title={pageTools?.enabled ? "Page tools are on for this tab" : "Page tools are off for this tab"}
                    className="w-full rounded px-2 py-1.5 text-left text-[12px] text-content hover:bg-content/5 disabled:opacity-40"
                    onClick={() => {
                      if (!pageTools) return;
                      run(async () => {
                        setPageTools(
                          await setBrowserPageTools(
                            activeTab.id,
                            !pageTools.enabled,
                          ),
                        );
                      });
                    }}
                  >
                    {pageTools?.enabled ? "Turn page tools off" : "Turn page tools on"}
                  </button>
                  {pageTools && pageTools.tools.length > 0 ? (
                    <ul className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto px-1">
                      {pageTools.tools.map((tool) => (
                        <li key={tool.name} className="min-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-content/80">
                              {tool.name}
                            </p>
                            {tool.consequentialHint ? (
                              <span className="shrink-0 rounded bg-state-warning/10 px-1 text-[10px] text-state-warning">
                                Changes
                              </span>
                            ) : null}
                          </div>
                          {tool.title ? (
                            <p className="truncate text-[10.5px] text-content-muted">
                              {tool.title}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {pageTools && pageTools.dropped > 0 ? (
                    <p className="px-1 pt-1 text-[10.5px] text-state-warning">
                      {pageTools.dropped === 1
                        ? "1 malformed tool report was refused"
                        : `${pageTools.dropped} malformed tool reports were refused`}
                    </p>
                  ) : null}
                  {pageTools?.truncated ? (
                    <p className="px-1 pt-1 text-[10.5px] text-content-muted">
                      List shortened to fit the limit
                    </p>
                  ) : null}
                  {pageTools?.lastError ? (
                    <p className="px-1 pt-1 text-[10.5px] text-state-danger">
                      {pageTools.lastError}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          aria-label="Annotate elements"
          aria-pressed={annotating}
          disabled={!sessionId}
          title={
            sessionId
              ? annotating
                ? "Stop annotating elements"
                : "Annotate elements for the chat"
              : "Annotate needs a session"
          }
          onClick={toggleAnnotating}
          className={`grid size-7 shrink-0 place-items-center rounded disabled:opacity-40 ${
            annotating
              ? "bg-selection text-content"
              : "text-content/60 hover:bg-content/5 hover:text-content"
          }`}
        >
          <MessageSquare className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Open in system browser"
          title="Open in system browser"
          className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
          onClick={() => run(() => openBrowserPaneExternal(activeTab.id))}
        >
          <ExternalLink className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Close browser pane"
          title="Close browser pane"
          className="grid size-7 shrink-0 place-items-center rounded text-content/60 hover:bg-content/5 hover:text-content"
          onClick={() => onClose(pane.id)}
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      {error ? (
        <div
          role="alert"
          className="border-b border-stroke px-3 py-1.5 text-[11px] text-state-danger"
        >
          {error}
        </div>
      ) : null}
      {activeDownloads.map((request) => (
        <div
          key={request.requestId}
          role="group"
          aria-label="Download request"
          data-browser-download-request={request.requestId}
          className="flex shrink-0 items-center gap-2 border-b border-stroke bg-content/[0.03] px-3 py-1.5"
        >
          <File className="size-3.5 shrink-0 text-content/50" strokeWidth={1.75} />
          <p className="min-w-0 flex-1 truncate text-[11.5px] text-content/70">
            {request.filename} · {downloadOrigin(request.sourceUrl)}
          </p>
          <button
            type="button"
            aria-label="Save download"
            disabled={choosingDownload !== null}
            onClick={() => saveDownload(request)}
            className="shrink-0 rounded-md bg-selection px-2 py-1 text-[11px] text-content hover:bg-content/15 disabled:opacity-40"
          >
            Save
          </button>
          <button
            type="button"
            aria-label="Cancel download"
            onClick={() => cancelDownload(request)}
            className="shrink-0 rounded-md px-2 py-1 text-[11px] text-content/60 hover:bg-content/5 hover:text-content"
          >
            Cancel
          </button>
        </div>
      ))}
      {downloadNotice?.phase === "started" || downloadNotice?.phase === "completed" ? (
        <div
          role="status"
          title={downloadNotice.destination ?? undefined}
          className="border-b border-stroke px-3 py-1.5 text-[11px] text-content/60"
        >
          {downloadNotice.phase === "started" ? "Download started" : "Download complete"}
          {" · "}
          {downloadNotice.filename}
        </div>
      ) : null}
      {downloadNotice?.phase === "failed" ? (
        <div
          role="alert"
          className="border-b border-stroke px-3 py-1.5 text-[11px] text-state-danger"
        >
          Download failed · {downloadNotice.filename}
          {downloadNotice.error ? ` · ${downloadNotice.error}` : ""}
        </div>
      ) : null}
      {vaultOffer && vaultOffer.pane === activeTab.id ? (
        <div
          role="group"
          aria-label="Save offered login"
          data-browser-vault-offer={pane.id}
          className="flex shrink-0 items-center gap-2 border-b border-stroke bg-content/[0.03] px-3 py-1.5"
        >
          <Shield className="size-3.5 shrink-0 text-content/50" strokeWidth={1.75} />
          <p className="min-w-0 flex-1 truncate text-[11.5px] text-content/70">
            {vaultOffer.username} · {vaultOffer.origin}
          </p>
          <button
            type="button"
            aria-label="Save login"
            onClick={acceptOffer}
            className="shrink-0 rounded-md bg-selection px-2 py-1 text-[11px] text-content hover:bg-content/15"
          >
            Save
          </button>
          <button
            type="button"
            aria-label="Dismiss save offer"
            onClick={dismissOffer}
            className="shrink-0 rounded-md px-2 py-1 text-[11px] text-content/60 hover:bg-content/5 hover:text-content"
          >
            Not now
          </button>
        </div>
      ) : null}
      {/* The native webview is drawn over this box by Rust. */}
      {annotating ? (
        <div className="shrink-0 border-b border-stroke px-2 py-2" data-browser-annotations={pane.id}>
          <div className="flex min-w-0 items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-[11.5px] text-content/55">
              {annotating && captured.length === 0
                ? "Click an element to annotate it."
                : annotationCountLabel(captured.length)}
            </p>
            <button
              type="button"
              aria-label="Stop annotating"
              onClick={stopAnnotating}
              className="grid size-6 place-items-center rounded text-content/50 hover:bg-content/5 hover:text-content"
            >
              <X className="size-3" strokeWidth={1.75} />
            </button>
          </div>
          {captured.length > 0 ? (
            <ul className="mt-1 flex max-h-28 flex-col gap-0.5 overflow-y-auto">
              {captured.map((annotation) => (
                <li key={annotation.id} className="group flex min-w-0 items-start gap-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11.5px] text-content/80">
                      {annotation.comment}
                    </p>
                    <p className="truncate font-mono text-[10px] text-content-muted">
                      {annotation.tag} · {annotation.selector}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove annotation: ${annotation.comment}`}
                    onClick={() => {
                      if (sessionId) removeAnnotationDraft(sessionId, annotation.id);
                    }}
                    className="mt-0.5 grid size-5 shrink-0 place-items-center rounded text-content/30 opacity-0 hover:bg-content/8 hover:text-content/70 group-hover:opacity-100 focus:opacity-100"
                  >
                    <X className="size-2.5" strokeWidth={1.75} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {captured.length > 0 ? (
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") sendAnnotations();
                }}
                placeholder="Ask about these elements…"
                aria-label="Ask about annotated elements"
                className="min-w-0 flex-1 rounded-md border border-stroke bg-transparent px-2 py-1.5 text-[12px] text-content placeholder:text-content-muted focus:outline-none"
              />
              <button
                type="button"
                aria-label="Send annotations to chat"
                disabled={!canSubmitAnnotations(sessionId)}
                onClick={sendAnnotations}
                className="grid size-7 shrink-0 place-items-center rounded-md bg-selection text-content enabled:hover:bg-content/15 disabled:opacity-40"
              >
                <ArrowUp className="size-3.5" strokeWidth={1.75} />
              </button>
            </div>
          ) : null}
          {annotateError ? (
            <p role="alert" className="mt-1 text-[10.5px] text-content-muted">
              Couldn't reach the annotation picker
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        {pane.tabs.filter((tab) => !tab.evicted).map((tab) => (
          <BrowserTabSurface
            key={tab.id}
            tab={tab}
            ownerSessionId={pane.ownerSessionId}
            shown={
              visible &&
              tab.id === pane.activeTabId &&
              !showAccess &&
              activeDownloads.length === 0
            }
            settled={settled}
            onTabChange={handleTabChange}
            onLoading={handleLoading}
            onTool={handleTool}
            onError={handleError}
          />
        ))}
      </div>
    </div>
  );
}
