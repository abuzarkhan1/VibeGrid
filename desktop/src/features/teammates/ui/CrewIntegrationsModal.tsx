import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { copyText } from "../../../platform/tauri/clipboard";
import type { TeammateProfile } from "../model/types";

type McpAclEntry = {
  readonly serverKey: string;
  readonly accountId?: string | null;
  readonly allowedTeammateIds: string[] | null;
};

type BridgeConfig = {
  readonly bridgeId: string;
  readonly platform: "slack" | "discord" | "telegram" | "whatsapp";
  readonly label: string;
  readonly enabled: boolean;
  readonly targetTeammateId?: string | null;
  readonly webhookRef?: string | null;
};

type LocalApiConfig = {
  readonly enabled: boolean;
  readonly bindAddr: string;
  readonly maxRunsPerHour: number;
  readonly allowRemoteApprovals?: boolean;
  readonly tokenPreview: string;
};

const ENFORCED_MCP_HARNESSES = new Set(["claude", "codex"]);

const CURATED_MCP_SERVERS = [
  { key: "github", label: "GitHub", detail: "PRs, issues, CI checks & code search" },
  { key: "linear", label: "Linear", detail: "Issues, projects & cycles" },
  { key: "notion", label: "Notion", detail: "Docs, specs & databases" },
  { key: "postgres", label: "Postgres", detail: "Read-only schema & query inspection" },
] as const;

const BRIDGE_PLATFORMS: readonly BridgeConfig["platform"][] = [
  "slack",
  "discord",
  "telegram",
  "whatsapp",
];

export function CrewIntegrationsModal({
  profiles,
  onClose,
}: {
  readonly profiles: readonly TeammateProfile[];
  readonly onClose: () => void;
}) {
  const [tab, setTab] = useState<"mcp" | "bridges" | "vault" | "api">("mcp");
  const [serverList, setServerList] = useState<Array<{ key: string; label: string; detail: string }>>(
    () => CURATED_MCP_SERVERS.map((s) => ({ ...s })),
  );
  const [customServerKey, setCustomServerKey] = useState("");
  const [acl, setAcl] = useState<McpAclEntry[]>(() =>
    CURATED_MCP_SERVERS.map((s) => ({
      serverKey: s.key,
      accountId: null,
      allowedTeammateIds: null,
    })),
  );
  const [bridges, setBridges] = useState<BridgeConfig[]>(() =>
    BRIDGE_PLATFORMS.map((p) => ({
      bridgeId: `bridge-${p}`,
      platform: p,
      label: `${p[0]!.toUpperCase()}${p.slice(1)} Bridge`,
      enabled: false,
      targetTeammateId: profiles[0]?.id ?? null,
      webhookRef: "",
    })),
  );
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
    if (!isTauri()) return;
    void invoke<Array<{ name?: string; id?: string; provider?: string }>>("mcp_discover", {
      cwd: "",
    })
      .then((res) => {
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
    void invoke<BridgeConfig[]>("crew_bridges_list")
      .then((rows) => {
        if (Array.isArray(rows) && rows.length > 0) setBridges(rows);
      })
      .catch(() => {});
    void invoke<LocalApiConfig>("crew_local_api_status")
      .then((cfg) => {
        if (cfg && typeof cfg.enabled === "boolean") setLocalApi(cfg);
      })
      .catch(() => {});
  }, []);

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

  const editBridgeDraft = (bridgeId: string, patch: Partial<BridgeConfig>) => {
    setBridgeError(null);
    setBridges((prev) =>
      prev.map((b) => (b.bridgeId === bridgeId ? { ...b, ...patch } : b)),
    );
  };

  const persistBridge = (config: BridgeConfig) => {
    setBridgeError(null);
    if (isTauri()) {
      void invoke("crew_bridges_save", { config }).catch((err) => {
        setBridgeError(String(err));
      });
    }
  };

  const updateBridge = (bridgeId: string, patch: Partial<BridgeConfig>) => {
    setBridgeError(null);
    setBridges((prev) =>
      prev.map((b) => {
        if (b.bridgeId !== bridgeId) return b;
        const updated = { ...b, ...patch };
        persistBridge(updated);
        return updated;
      }),
    );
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
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`tm-btn tm-btn--sm ${tab === t.id ? "tm-btn--primary" : "tm-btn--ghost"}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "mcp" ? (
          <div className="flex flex-col gap-2">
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
              const unsupportedRestricted = profiles.filter((p) => {
                const allowed =
                  !entry?.allowedTeammateIds || entry.allowedTeammateIds.includes(p.id);
                if (allowed) return false;
                const harness = (
                  p.taskModelSelection?.harness ||
                  p.chatModelSelection.harness ||
                  ""
                ).toLowerCase();
                return !ENFORCED_MCP_HARNESSES.has(harness);
              });
              return (
                <div
                  key={srv.key}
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
                      const enforced = ENFORCED_MCP_HARNESSES.has(harness);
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
                          {!enforced && harness ? (
                            <span className="text-[10px] text-content-muted">({harness})</span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                  {unsupportedRestricted.length > 0 ? (
                    <div
                      role="note"
                      className="mt-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
                    >
                      CLI-level MCP blocking is enforced on Claude and Codex only.{" "}
                      {unsupportedRestricted.map((p) => p.name).join(", ")}{" "}
                      {unsupportedRestricted.length === 1 ? "uses" : "use"} an unsupported harness — switch to Claude or Codex for hard enforcement.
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
            {bridges.map((b) => (
              <div
                key={b.bridgeId}
                className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-content">{b.label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-label={`Enable ${b.label}`}
                    aria-checked={b.enabled}
                    className="tm-switch"
                    onClick={() => updateBridge(b.bridgeId, { enabled: !b.enabled })}
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    className="tm-input flex-1 font-mono text-[11.5px]"
                    placeholder="Vault ref (e.g. op://Team/SlackBot/webhook)"
                    value={b.webhookRef ?? ""}
                    onChange={(e) => editBridgeDraft(b.bridgeId, { webhookRef: e.target.value })}
                    onBlur={() => persistBridge(b)}
                  />
                  <button
                    type="button"
                    className="tm-btn tm-btn--sm tm-btn--ghost"
                    onClick={() => persistBridge(b)}
                  >
                    Save
                  </button>
                </div>
              </div>
            ))}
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
