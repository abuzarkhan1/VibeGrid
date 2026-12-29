import {connectorPresets,connectorList,connectConnector,onConnectorEvent} from "../../../platform/tauri/mcpConnectors";
import {connectErrorCopy,type ConnectorPreset,type ConnectorView} from "../../settings/model/connectors";
import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { copyText } from "../../../platform/tauri/clipboard";
import {
  enforcementBadgeClassName,
  FALLBACK_MCP_ENFORCEMENT_INFO,
  formatEnforceableHarnesses,
  getMcpEnforcementForHarness,
  isHarnessMcpEnforceable,
  loadMcpEnforcementInfo,
  type McpEnforcementInfo,
  type McpEnforcementMode,
} from "../model/mcpEnforcement";
import type { TeammateProfile } from "../model/types";
import {
  BRIDGE_EVENT_KINDS,
  DEFAULT_BRIDGE_EVENTS,
  defaultBridgeConfigs,
  formatErrorMessage,
  mergeBridgeConfigs,
  parseAllowlistText,
  saveCrewBridge,
  sendCrewBridgeTest,
  type BridgeEventKind,
  type CrewBridgeConfig,
} from "../model/crewBridges";
import { useCrewText, type CrewMessageKey } from "../model/crewI18n";

type McpAclEntry = {
  readonly serverKey: string;
  readonly accountId?: string | null;
  readonly allowedTeammateIds: string[] | null;
};

type LocalApiConfig = {
  readonly enabled: boolean;
  readonly bindAddr: string;
  readonly maxRunsPerHour: number;
  readonly allowRemoteApprovals?: boolean;
  readonly tokenPreview: string;
};

const CURATED_MCP_SERVERS = [
  { key: "github", label: "GitHub", detail: "PRs, issues, CI checks & code search" },
  { key: "linear", label: "Linear", detail: "Issues, projects & cycles" },
  { key: "notion", label: "Notion", detail: "Docs, specs & databases" },
  { key: "postgres", label: "Postgres", detail: "Read-only schema & query inspection" },
] as const;

const EVENT_LABEL_KEY: Record<BridgeEventKind, CrewMessageKey> = {
  task_completed: "crew.bridges.event.task_completed",
  needs_approval: "crew.bridges.event.needs_approval",
  task_failed: "crew.bridges.event.task_failed",
};

export function CrewIntegrationsModal({
  profiles,
  onClose,
}: {
  readonly profiles: readonly TeammateProfile[];
  readonly onClose: () => void;
}) {
  const { t } = useCrewText();
  const [tab, setTab] = useState<"mcp" | "bridges" | "vault" | "api">("mcp");
  const [enforcementInfo, setEnforcementInfo] = useState<readonly McpEnforcementInfo[]>(
    () => FALLBACK_MCP_ENFORCEMENT_INFO,
  );
  const [serverList, setServerList] = useState<Array<{ key: string; label: string; detail: string }>>(
    () => CURATED_MCP_SERVERS.map((s) => ({ ...s })),
  );
  const [presets,setPresets]=useState<ConnectorPreset[]>([]);
  const [accounts,setAccounts]=useState<ConnectorView[]>([]);
  const [connecting,setConnecting]=useState("");
  const [loginError,setLoginError]=useState("");
  useEffect(()=>{
    if(!isTauri())return;
    let active=true;
    const sync=()=>void connectorList().then(list=>{if(active && Array.isArray(list))setAccounts(list);}).catch(()=>{});
    void connectorPresets().then(list=>{if(active && Array.isArray(list))setPresets(list.filter(p=>!p.requiresOwnApp));}).catch(()=>{});
    sync();
    const stop=onConnectorEvent(sync);
    return ()=>{active=false;stop();};
  },[]);
  const [customServerKey, setCustomServerKey] = useState("");
  const [acl, setAcl] = useState<McpAclEntry[]>(() =>
    CURATED_MCP_SERVERS.map((s) => ({
      serverKey: s.key,
      accountId: null,
      allowedTeammateIds: null,
    })),
  );
  const [bridges, setBridges] = useState<CrewBridgeConfig[]>(() =>
    defaultBridgeConfigs(profiles[0]?.id ?? null),
  );
  const [allowlistDrafts, setAllowlistDrafts] = useState<Record<string, string>>({});
  const [testingBridgeId, setTestingBridgeId] = useState<string | null>(null);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);
  const [localApi, setLocalApi] = useState<LocalApiConfig>({
    enabled: false,
    bindAddr: "Stopped",
    maxRunsPerHour: 30,
    allowRemoteApprovals: false,
    tokenPreview: "vg_local_****",
  });
  const [tokenCopied, setTokenCopied] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [vaultHandle, setVaultHandle] = useState("op://Engineering/VibeGrid/api_key");

  useEffect(() => {
    let cancelled = false;
    void loadMcpEnforcementInfo().then((rows) => {
      if (!cancelled) setEnforcementInfo(rows);
    });
    if (!isTauri()) {
      return () => {
        cancelled = true;
      };
    }
    void invoke<Array<{ name?: string; id?: string; provider?: string }>>("mcp_discover", {
      cwd: "",
    })
      .then((res) => {
        if (cancelled) return;
        const discovered = Array.isArray(res) ? res : [];
        if (discovered.length === 0) return;
        setServerList((prev) => {
          const existing = new Set(prev.map((s) => s.key));
          const extra = discovered
            .map((d) => (d.name ?? d.id ?? "").trim())
            .filter((name) => name && !existing.has(name))
            .map((name) => ({ key: name, label: name, detail: "Discovered MCP server" }));
          return extra.length > 0 ? [...prev, ...extra] : prev;
        });
      })
      .catch(() => {});
    void invoke<McpAclEntry[]>("teammates_mcp_acl_list")
      .then((rows) => {
        if (cancelled) return;
        if (Array.isArray(rows) && rows.length > 0) {
          setAcl(rows);
          setServerList((prev) => {
            const existing = new Set(prev.map((s) => s.key));
            const extra = rows
              .filter((r) => !existing.has(r.serverKey))
              .map((r) => ({ key: r.serverKey, label: r.serverKey, detail: "Configured ACL rule" }));
            return extra.length > 0 ? [...prev, ...extra] : prev;
          });
        }
      })
      .catch(() => {});
    void invoke<CrewBridgeConfig[]>("crew_bridges_list")
      .then((rows) => {
        if (!cancelled && Array.isArray(rows) && rows.length > 0) {
          const merged = mergeBridgeConfigs(rows, profiles[0]?.id ?? null);
          setBridges(merged);
          setAllowlistDrafts(() => {
            const next: Record<string, string> = {};
            for (const item of merged) {
              next[item.bridgeId] = (item.inboundAllowlist ?? []).join(", ");
            }
            return next;
          });
        }
      })
      .catch(() => {});
    void invoke<LocalApiConfig>("crew_local_api_status")
      .then((cfg) => {
        if (!cancelled && cfg && typeof cfg.enabled === "boolean") setLocalApi(cfg);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const modeLabel = (mode: McpEnforcementMode): string => {
    if (mode === "native") return t("crew.mcp.badge.native");
    if (mode === "isolated-config") return t("crew.mcp.badge.isolated");
    return t("crew.mcp.badge.blocked");
  };

  const toggleMcpTeammate = (serverKey: string, teammateId: string) => {
    setAcl((prev) => {
      const hasEntry = prev.some((e) => e.serverKey === serverKey);
      const list = hasEntry
        ? prev
        : [...prev, { serverKey, accountId: null, allowedTeammateIds: null }];
      return list.map((entry) => {
        if (entry.serverKey !== serverKey) return entry;
        const base = entry.allowedTeammateIds ?? profiles.map((p) => p.id);
        const nextAllowed = base.includes(teammateId)
          ? base.filter((id) => id !== teammateId)
          : [...base, teammateId];
        const updated: McpAclEntry = { ...entry, allowedTeammateIds: nextAllowed };
        if (isTauri()) {
          void invoke("teammates_mcp_acl_set", { entry: updated }).catch(() => {});
        }
        return updated;
      });
    });
  };

  const withDraftAllowlist = (config: CrewBridgeConfig): CrewBridgeConfig => {
    const rawDraft = allowlistDrafts[config.bridgeId];
    if (rawDraft === undefined) return config;
    return {
      ...config,
      inboundAllowlist: parseAllowlistText(rawDraft),
    };
  };

  const editBridgeDraft = (bridgeId: string, patch: Partial<CrewBridgeConfig>) => {
    setBridgeError(null);
    setBridgeNotice(null);
    setBridges((prev) =>
      prev.map((b) => (b.bridgeId === bridgeId ? { ...b, ...patch } : b)),
    );
  };

  const persistBridge = async (config: CrewBridgeConfig): Promise<boolean> => {
    const normalized = withDraftAllowlist(config);
    setBridgeError(null);
    setBridgeNotice(null);
    setBridges((prev) =>
      prev.map((b) => (b.bridgeId === normalized.bridgeId ? normalized : b)),
    );
    if (!isTauri()) return true;
    try {
      await saveCrewBridge(normalized);
      return true;
    } catch (err) {
      setBridgeError(formatErrorMessage(err));
      return false;
    }
  };

  const updateBridge = (bridgeId: string, patch: Partial<CrewBridgeConfig>) => {
    setBridgeError(null);
    setBridgeNotice(null);
    setBridges((prev) =>
      prev.map((b) => {
        if (b.bridgeId !== bridgeId) return b;
        const updated = withDraftAllowlist({ ...b, ...patch });
        void persistBridge(updated);
        return updated;
      }),
    );
  };

  const toggleBridgeEvent = (bridge: CrewBridgeConfig, eventKind: BridgeEventKind) => {
    const current = bridge.events ?? [...DEFAULT_BRIDGE_EVENTS];
    const nextEvents = current.includes(eventKind)
      ? current.filter((ev) => ev !== eventKind)
      : [...current, eventKind];
    updateBridge(bridge.bridgeId, { events: nextEvents });
  };

  const sendBridgeTest = async (bridge: CrewBridgeConfig) => {
    if (testingBridgeId) return;
    setBridgeError(null);
    setBridgeNotice(null);
    setTestingBridgeId(bridge.bridgeId);
    try {
      const saved = await persistBridge(bridge);
      if (!saved) return;
      if (!isTauri()) return;
      const outcome = await sendCrewBridgeTest(bridge.bridgeId);
      setBridges((prev) =>
        prev.map((item) =>
          item.bridgeId === bridge.bridgeId
            ? {
                ...item,
                lastSentAt: outcome.sentAt ?? Date.now(),
                lastError: null,
              }
            : item,
        ),
      );
      setBridgeNotice(t("crew.bridges.testSent"));
    } catch (err) {
      const safeErr = formatErrorMessage(err);
      setBridgeError(safeErr);
      setBridges((prev) =>
        prev.map((item) =>
          item.bridgeId === bridge.bridgeId
            ? {
                ...item,
                lastError: safeErr,
              }
            : item,
        ),
      );
    } finally {
      setTestingBridgeId(null);
    }
  };

  const toggleLocalApi = (
    enabled: boolean,
    maxRunsPerHour = localApi.maxRunsPerHour,
    allowRemoteApprovals = Boolean(localApi.allowRemoteApprovals),
  ) => {
    setLocalApi((cur) => ({ ...cur, enabled, maxRunsPerHour, allowRemoteApprovals }));
    if (isTauri()) {
      void invoke<LocalApiConfig>("crew_local_api_configure", {
        enabled,
        maxRunsPerHour,
        allowRemoteApprovals,
      })
        .then((cfg) => {
          if (cfg && typeof cfg.enabled === "boolean") setLocalApi(cfg);
        })
        .catch(() => {});
    }
  };

  return (
    <Modal
      onClose={onClose}
      title="Crew Integrations & Security"
      description="Per-teammate MCP access control, messaging bridges, secret vaults, and local automation API."
      size="lg"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm flex flex-col gap-3 px-4 pb-4" data-crew-integrations-modal>
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {(
            [
              { id: "mcp", label: "MCP ACL" },
              { id: "bridges", label: "Messaging Bridges" },
              { id: "vault", label: "Password Vaults" },
              { id: "api", label: "Local Scripts API" },
            ] as const
          ).map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              role="tab"
              aria-selected={tab === tItem.id}
              className={`tm-btn tm-btn--sm ${tab === tItem.id ? "tm-btn--primary" : "tm-btn--ghost"}`}
              onClick={() => setTab(tItem.id)}
            >
              {tItem.label}
            </button>
          ))}
        </div>

        {tab === "mcp" ? (
          <div className="flex flex-col gap-2">
            {presets.length>0 && <section aria-label="OAuth connectors" className="flex flex-wrap gap-2">
              {presets.map(p=>{
                const linked=accounts.some(a=>a.preset===p.id && a.status==="connected");
                return <button type="button" key={p.id} title={p.description} disabled={linked || !!connecting} className="tm-btn tm-btn--sm"
                  onClick={async()=>{
                    setLoginError("");setConnecting(p.id);
                    try{
                      const view=await connectConnector({preset:p.id});
                      setAccounts(old=>[view,...old.filter(a=>a.id!==view.id)]);
                      if(view.status==="connected")setServerList(old=>old.some(s=>s.key===p.id)?old:[...old,{key:p.id,label:p.label,detail:p.description}]);
                    }catch(e){setLoginError(connectErrorCopy(e));}finally{setConnecting("");}
                  }}>{linked?"✓":connecting===p.id?"Connecting…":"Connect"} {p.label}</button>;
              })}
              {loginError && <div role="alert">{loginError}</div>}
            </section>}
            <div className="flex items-center gap-1.5">
              <input
                aria-label="Add custom MCP server key"
                className="tm-input flex-1 text-[12px]"
                placeholder="Add any MCP server name (e.g. stripe, jira, playwright)…"
                value={customServerKey}
                onChange={(e) => setCustomServerKey(e.target.value)}
              />
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                onClick={() => {
                  const key = customServerKey.trim().replace(/\s+/g, "-");
                  if (!key) return;
                  if (!serverList.some((s) => s.key === key)) {
                    setServerList((prev) => [...prev, { key, label: key, detail: "Custom MCP server" }]);
                  }
                  setCustomServerKey("");
                }}
              >
                Add server
              </button>
            </div>
            {serverList.map((srv) => {
              const entry = acl.find((a) => a.serverKey === srv.key);
              const blockedRestricted = profiles.filter((p) => {
                const allowed =
                  !entry?.allowedTeammateIds || entry.allowedTeammateIds.includes(p.id);
                if (allowed) return false;
                const harness = (
                  p.taskModelSelection?.harness ||
                  p.chatModelSelection.harness ||
                  ""
                ).toLowerCase();
                const info = getMcpEnforcementForHarness(enforcementInfo, harness);
                return !isHarnessMcpEnforceable(info.mode);
              });
              const blockedHarnesses = Array.from(
                new Set(
                  blockedRestricted.map((p) =>
                    (
                      p.taskModelSelection?.harness ||
                      p.chatModelSelection.harness ||
                      "unknown"
                    ).toLowerCase(),
                  ),
                ),
              ).join(", ");
              return (
                <div
                  key={srv.key}
                  data-mcp-server-card={srv.key}
                  className="rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-semibold text-content">{srv.label}</div>
                      <div className="text-[11px] text-content-muted">{srv.detail}</div>
                    </div>
                    <span className="tm-chip">
                      {entry?.allowedTeammateIds
                        ? `${entry.allowedTeammateIds.length} allowed`
                        : "All teammates"}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {profiles.map((p) => {
                      const allowed =
                        !entry?.allowedTeammateIds ||
                        entry.allowedTeammateIds.includes(p.id);
                      const harness = (
                        p.taskModelSelection?.harness ||
                        p.chatModelSelection.harness ||
                        ""
                      ).toLowerCase();
                      const info = getMcpEnforcementForHarness(enforcementInfo, harness);
                      return (
                        <label
                          key={p.id}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--tm-border)] px-2 py-0.5 text-[11.5px]"
                        >
                          <input
                            type="checkbox"
                            checked={allowed}
                            onChange={() => toggleMcpTeammate(srv.key, p.id)}
                          />
                          <span>{p.name}</span>
                          {harness ? (
                            <span
                              data-mcp-enforcement-badge={info.mode}
                              title={info.mechanism}
                              className={enforcementBadgeClassName(info.mode)}
                            >
                              {t("crew.mcp.harnessBadge", {
                                harness,
                                mode: modeLabel(info.mode),
                              })}
                            </span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                  {blockedRestricted.length > 0 ? (
                    <div
                      role="note"
                      className="mt-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
                    >
                      {t("crew.mcp.blockedNotice", {
                        names: blockedRestricted.map((p) => p.name).join(", "),
                        harnesses: blockedHarnesses,
                        enforceable: formatEnforceableHarnesses(enforcementInfo),
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === "bridges" ? (
          <div className="flex flex-col gap-2">
            {bridgeError ? (
              <div className="tm-banner text-[12px]" role="alert">
                {bridgeError}
              </div>
            ) : null}
            {bridgeNotice ? (
              <div className="tm-banner text-[12px]" role="status">
                {bridgeNotice}
              </div>
            ) : null}
            {bridges.map((b) => {
              const subscribed = b.events ?? [...DEFAULT_BRIDGE_EVENTS];
              const allowlistValue =
                allowlistDrafts[b.bridgeId] ?? (b.inboundAllowlist ?? []).join(", ");
              const isTesting = testingBridgeId === b.bridgeId;
              return (
                <div
                  key={b.bridgeId}
                  data-bridge-card={b.bridgeId}
                  className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-content">{b.label}</span>
                      <span className="tm-chip">
                        {b.platform === "telegram"
                          ? t("crew.bridges.outboundInbound")
                          : t("crew.bridges.outboundOnly")}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label={`Enable ${b.label}`}
                      aria-checked={b.enabled}
                      className="tm-switch"
                      onClick={() => updateBridge(b.bridgeId, { enabled: !b.enabled })}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      className="tm-input min-w-[200px] flex-1 font-mono text-[11.5px]"
                      placeholder={t("crew.bridges.vaultRefPlaceholder")}
                      value={b.webhookRef ?? ""}
                      onChange={(e) => editBridgeDraft(b.bridgeId, { webhookRef: e.target.value })}
                      onBlur={() => void persistBridge(b)}
                    />
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      onClick={() => void persistBridge(b)}
                    >
                      {t("crew.bridges.save")}
                    </button>
                    <button
                      type="button"
                      data-bridge-send-test={b.bridgeId}
                      className="tm-btn tm-btn--sm tm-btn--primary"
                      disabled={isTesting}
                      onClick={() => void sendBridgeTest(b)}
                    >
                      {isTesting ? t("crew.bridges.sendingTest") : t("crew.bridges.sendTest")}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-content-muted">
                        {t("crew.bridges.eventsLabel")}:
                      </span>
                      {BRIDGE_EVENT_KINDS.map((evt) => (
                        <label
                          key={evt}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--tm-border)] px-2 py-0.5 text-[11px]"
                        >
                          <input
                            type="checkbox"
                            data-bridge-event={evt}
                            checked={subscribed.includes(evt)}
                            onChange={() => toggleBridgeEvent(b, evt)}
                          />
                          <span>{t(EVENT_LABEL_KEY[evt])}</span>
                        </label>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-content-muted">
                      <span>{t("crew.bridges.targetTeammate")}</span>
                      <select
                        aria-label={`${b.label} ${t("crew.bridges.targetTeammate")}`}
                        className="tm-input py-0.5 text-[11.5px]"
                        value={b.targetTeammateId ?? ""}
                        onChange={(e) =>
                          updateBridge(b.bridgeId, {
                            targetTeammateId: e.target.value || null,
                          })
                        }
                      >
                        <option value="">{t("crew.bridges.allTeammates")}</option>
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {b.platform === "telegram" ? (
                    <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--tm-border)] bg-content/[0.02] p-2">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                          <span>{t("crew.bridges.telegramChatIdLabel")}</span>
                          <input
                            data-bridge-telegram-chat={b.bridgeId}
                            className="tm-input font-mono text-[11.5px]"
                            placeholder={t("crew.bridges.telegramChatIdPlaceholder")}
                            value={b.telegramChatId ?? ""}
                            onChange={(e) =>
                              editBridgeDraft(b.bridgeId, { telegramChatId: e.target.value })
                            }
                            onBlur={() => void persistBridge(b)}
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                          <span>{t("crew.bridges.inboundAllowlistLabel")}</span>
                          <input
                            data-bridge-inbound-allowlist={b.bridgeId}
                            className="tm-input font-mono text-[11.5px]"
                            placeholder={t("crew.bridges.inboundAllowlistPlaceholder")}
                            value={allowlistValue}
                            onChange={(e) => {
                              const nextRaw = e.target.value;
                              setAllowlistDrafts((prev) => ({
                                ...prev,
                                [b.bridgeId]: nextRaw,
                              }));
                              editBridgeDraft(b.bridgeId, {
                                inboundAllowlist: parseAllowlistText(nextRaw),
                              });
                            }}
                            onBlur={() => void persistBridge(b)}
                          />
                        </label>
                      </div>
                      <p className="m-0 text-[10.5px] text-content-muted">
                        {t("crew.bridges.telegramInboundHint")}
                      </p>
                    </div>
                  ) : null}

                  {b.platform === "whatsapp" ? (
                    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                      <span>{t("crew.bridges.whatsappPhoneIdLabel")}</span>
                      <input
                        data-bridge-whatsapp-phone={b.bridgeId}
                        className="tm-input font-mono text-[11.5px]"
                        placeholder={t("crew.bridges.whatsappPhoneIdPlaceholder")}
                        value={b.telegramChatId ?? ""}
                        onChange={(e) =>
                          editBridgeDraft(b.bridgeId, { telegramChatId: e.target.value })
                        }
                        onBlur={() => void persistBridge(b)}
                      />
                    </label>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-content-muted">
                    <span data-bridge-last-sent={b.bridgeId}>
                      {b.lastSentAt
                        ? t("crew.bridges.lastSent", {
                            time: new Date(b.lastSentAt).toLocaleString(),
                          })
                        : t("crew.bridges.neverSent")}
                    </span>
                    {b.lastError ? (
                      <span
                        data-bridge-last-error={b.bridgeId}
                        className="text-[var(--color-state-error-fg)]"
                      >
                        {t("crew.bridges.lastError", { error: b.lastError })}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === "vault" ? (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3 text-[12px]">
            <div className="font-semibold text-content">1Password (`op://`) & Bitwarden (`bw://`) Connectors</div>
            <p className="m-0 text-content-muted">
              Validate vault handles (`op://vault/item/field` or `bw://item/field`). Bridge configs reject raw URLs or plaintext tokens on save.
            </p>
            <input
              aria-label="Test vault reference"
              className="tm-input font-mono text-[11.5px]"
              value={vaultHandle}
              onChange={(e) => setVaultHandle(e.target.value)}
            />
            <div className="text-[11px] text-content-muted">
              {/^(op:\/\/[^/]+\/[^/]+\/[^/]+|bw:\/\/[^/]+\/[^/]+)$/.test(vaultHandle.trim())
                ? "Format matches vault handle syntax."
                : "Expected format: op://<vault>/<item>/<field> or bw://<item>/<field>"}
            </div>
          </div>
        ) : null}

        {tab === "api" ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3 text-[12px]">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-content">Loopback Scripts HTTP API (`127.0.0.1`)</div>
                <div className="text-[11px] text-content-muted">
                  Rejects browser Origin headers, binds strictly to localhost, and enforces hourly rate limits.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Enable Local Scripts API"
                aria-checked={localApi.enabled}
                className="tm-switch"
                onClick={() => toggleLocalApi(!localApi.enabled)}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-content-muted">Bound listener</span>
              <code className="rounded bg-content/10 px-2 py-0.5 text-[11px]">
                {localApi.bindAddr}
              </code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-content-muted">Bearer token</span>
              <div className="flex items-center gap-1.5">
                <code className="rounded bg-content/10 px-2 py-0.5 text-[11px]">
                  {localApi.tokenPreview}
                </code>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--ghost"
                  onClick={() => {
                    if (!isTauri()) return;
                    void invoke<string>("crew_local_api_get_token")
                      .then((tok) => copyText(tok))
                      .then(() => {
                        setTokenCopied(true);
                        window.setTimeout(() => setTokenCopied(false), 1800);
                      })
                      .catch(() => {});
                  }}
                >
                  {tokenCopied ? "Copied" : "Copy token"}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-content">Allow remote approvals (`/v1/approval`)</div>
                <div className="text-[11px] text-content-muted">
                  Off by default. Enable only if trusted local scripts should approve tool prompts.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Allow remote approvals"
                aria-checked={Boolean(localApi.allowRemoteApprovals)}
                className="tm-switch"
                onClick={() =>
                  toggleLocalApi(
                    localApi.enabled,
                    localApi.maxRunsPerHour,
                    !localApi.allowRemoteApprovals,
                  )
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-content-muted">Max requests / hour</span>
              <input
                type="number"
                min={1}
                max={500}
                className="tm-input w-24 text-right tabular-nums"
                value={localApi.maxRunsPerHour}
                onChange={(e) =>
                  toggleLocalApi(localApi.enabled, Math.max(1, Number(e.target.value) || 30))
                }
              />
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
