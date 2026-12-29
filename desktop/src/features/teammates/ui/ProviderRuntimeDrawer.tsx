import {managedProviders,lastUpdateFailed,setManagedProvider,shouldInstall} from "../model/managedRuntimeUpdates";
import {saveProviderBinaryPath,loadProviderBinaryPath,type ConfigurableBinaryProvider} from "../../providers/model/providerBinaryPaths";
import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { copyText } from "../../../platform/tauri/clipboard";
import { useCrewText, type CrewMessageKey } from "../model/crewI18n";
import {
  clearCustomOpenAiEndpoint,
  isSafeHttpsUrl,
  loadCustomOpenAiEndpoint,
  sanitizeRuntimeError,
  saveCustomOpenAiEndpoint,
  type LocalModelServer,
  type ProviderRuntimePhase,
  type ProviderRuntimeProgressEvent,
  type ProviderRuntimeStatus,
} from "../model/providerRuntime";
import "../styles/teammates.css";

export type {
  CustomOpenAiEndpoint,
  LocalModelServer,
  ProviderInstallMode,
  ProviderRuntimePhase,
  ProviderRuntimeProgressEvent,
  ProviderRuntimeStatus,
} from "../model/providerRuntime";

const PHASE_KEYS: Record<ProviderRuntimePhase, CrewMessageKey> = {
  downloading: "crew.runtime.phase.downloading",
  verifying: "crew.runtime.phase.verifying",
  extracting: "crew.runtime.phase.extracting",
  installing: "crew.runtime.phase.installing",
  ready: "crew.runtime.phase.ready",
  error: "crew.runtime.phase.error",
};

export function ProviderRuntimeDrawer({
  initialRuntimes,
  initialLocalServers,
  autoScan = false,
}: {
  readonly initialRuntimes?: readonly ProviderRuntimeStatus[];
  readonly initialLocalServers?: readonly LocalModelServer[];
  readonly autoScan?: boolean;
}) {
  const { t } = useCrewText();
  const [managed,setManaged]=useState(managedProviders);
  const [runtimes, setRuntimes] = useState<readonly ProviderRuntimeStatus[]>(
    initialRuntimes ?? [],
  );
  const [servers, setServers] = useState<readonly LocalModelServer[]>(
    initialLocalServers ?? [],
  );
  const [loading, setLoading] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [progressById, setProgressById] = useState<
    Readonly<Record<string, ProviderRuntimeProgressEvent>>
  >({});
  const [notice, setNotice] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const initialEndpoint = loadCustomOpenAiEndpoint();
  const [endpointLabel, setEndpointLabel] = useState(initialEndpoint?.label ?? "");
  const [endpointBaseUrl, setEndpointBaseUrl] = useState(initialEndpoint?.baseUrl ?? "");
  const [endpointApiKeyVaultRef, setEndpointApiKeyVaultRef] = useState(
    initialEndpoint?.apiKeyVaultRef ?? "",
  );
  const [endpointErrorKey, setEndpointErrorKey] = useState<CrewMessageKey | null>(null);
  const [endpointSavedMsg, setEndpointSavedMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    setDrawerError(null);
    try {
      const [probed, local] = await Promise.all([
        invoke<ProviderRuntimeStatus[]>("provider_runtime_probe"),
        invoke<LocalModelServer[]>("provider_runtime_detect_local_servers"),
      ]);
      if (Array.isArray(probed)) setRuntimes(probed);
      if (Array.isArray(local)) setServers(local);
      setNotice(null);
    } catch (err) {
      setDrawerError(t("crew.runtime.scanFailed", { error: sanitizeRuntimeError(err) }));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (autoScan && !initialRuntimes && !initialLocalServers) {
      void refresh();
    }
  }, [autoScan, initialRuntimes, initialLocalServers, refresh]);

  const handleCheckUpdates = useCallback(async () => {
    if (!isTauri()) return;
    setCheckingUpdates(true);
    setDrawerError(null);
    try {
      const updated = await invoke<ProviderRuntimeStatus[]>("provider_runtime_check_updates");
      if (Array.isArray(updated)) setRuntimes(updated);
      setNotice(null);
    } catch (err) {
      setDrawerError(t("crew.runtime.updateCheckFailed", { error: sanitizeRuntimeError(err) }));
    } finally {
      setCheckingUpdates(false);
    }
  }, [t]);

  const handleCopyInstallCmd = async (rt: ProviderRuntimeStatus) => {
    const cmd = rt.installCommand?.trim() || `${rt.binary} --version`;
    await copyText(cmd).catch(() => {});
    setNotice(t("crew.runtime.copiedInstallCmd", { command: cmd }));
  };

  const handleInstall = async (rt: ProviderRuntimeStatus) => {
    if (!isTauri() || installingId !== null) return;
    setInstallingId(rt.providerId);
    setDrawerError(null);
    setNotice(null);
    setProgressById((prev) => ({
      ...prev,
      [rt.providerId]: { providerId: rt.providerId, phase: "downloading", progressPct: 0 },
    }));

    let unlisten: UnlistenFn | null = null;
    try {
      unlisten = await listen<ProviderRuntimeProgressEvent>(
        "provider-runtime-progress",
        (event) => {
          const payload = event.payload;
          if (!payload || typeof payload.providerId !== "string") return;
          setProgressById((prev) => ({ ...prev, [payload.providerId]: payload }));
        },
      );
      const updated = await invoke<ProviderRuntimeStatus>("provider_runtime_install", {
        providerId: rt.providerId,
      });
      if (updated) {
        setRuntimes((prev) =>
          prev.map((item) => (item.providerId === rt.providerId ? updated : item)),
        );
        setNotice(
          t("crew.runtime.installComplete", {
            label: updated.label,
            version: updated.version ?? updated.latestVersion ?? "",
          }),
        );
      }
    } catch (err) {
      const safeErr = sanitizeRuntimeError(err);
      setDrawerError(t("crew.runtime.installFailed", { error: safeErr }));
      setRuntimes((prev) =>
        prev.map((item) =>
          item.providerId === rt.providerId ? { ...item, error: safeErr } : item,
        ),
      );
    } finally {
      if (unlisten) unlisten();
      setInstallingId(null);
      setProgressById((prev) => {
        const next = { ...prev };
        delete next[rt.providerId];
        return next;
      });
    }
  };

  const handleSaveEndpoint = () => {
    setEndpointSavedMsg(null);
    const result = saveCustomOpenAiEndpoint({
      label: endpointLabel,
      baseUrl: endpointBaseUrl,
      apiKeyVaultRef: endpointApiKeyVaultRef,
    });
    if (!result.ok) {
      setEndpointErrorKey(result.errorKey);
      return;
    }
    setEndpointErrorKey(null);
    setEndpointLabel(result.value.label);
    setEndpointBaseUrl(result.value.baseUrl);
    setEndpointApiKeyVaultRef(result.value.apiKeyVaultRef ?? "");
    setEndpointSavedMsg(t("crew.runtime.endpointSaved"));
  };

  const handleClearEndpoint = () => {
    clearCustomOpenAiEndpoint();
    setEndpointLabel("");
    setEndpointBaseUrl("");
    setEndpointApiKeyVaultRef("");
    setEndpointErrorKey(null);
    setEndpointSavedMsg(t("crew.runtime.endpointCleared"));
  };

  return (
    <div
      className="tm flex flex-col gap-3 rounded-xl border border-stroke bg-surface p-3.5"
      data-provider-runtime-drawer
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-ui font-medium text-content">{t("crew.runtime.title")}</div>
          <div className="text-ui-sm text-content-muted">{t("crew.runtime.subtitle")}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="h-7 rounded-lg border border-stroke bg-surface px-2.5 text-[12px] text-content hover:border-content/25 disabled:opacity-45"
            disabled={loading || checkingUpdates || installingId !== null}
            onClick={() => void handleCheckUpdates()}
          >
            {checkingUpdates ? t("crew.runtime.checkingUpdates") : t("crew.runtime.checkUpdates")}
          </button>
          <button
            type="button"
            className="h-7 rounded-lg border border-stroke bg-surface px-2.5 text-[12px] text-content hover:border-content/25 disabled:opacity-45"
            disabled={loading || checkingUpdates || installingId !== null}
            onClick={() => void refresh()}
          >
            {loading ? t("crew.runtime.scanning") : t("crew.runtime.rescan")}
          </button>
        </div>
      </div>

      {drawerError ? (
        <div
          role="alert"
          className="rounded-lg border border-stroke bg-content/[0.04] px-2.5 py-1.5 text-[11.5px] text-danger-fg"
        >
          {drawerError}
        </div>
      ) : null}

      {notice ? (
        <div className="rounded-lg border border-stroke bg-content/[0.04] px-2.5 py-1.5 text-[11.5px] text-content-muted">
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {runtimes.map((rt) => {
          const progress = progressById[rt.providerId];
          const isInstallingThis = installingId === rt.providerId;
          const isUpdateAvailable =
            Boolean(rt.updateAvailable) || rt.status === "update-available";
          const isBinaryInstallable = rt.installMode === "binary";
          const isExplicitUnavailable =
            rt.installMode === "unavailable" || rt.status === "unavailable";
          const isLegacyNotInstalled =
            !rt.installed && rt.installMode === undefined && rt.status === "not-installed";
          const sanitizedCardError = rt.error ? sanitizeRuntimeError(rt.error) : null;
          const pct = Math.min(100, Math.max(0, Math.round(progress?.progressPct ?? 0)));

          return (
            <div
              key={rt.providerId}
              data-runtime-provider={rt.providerId}
              className="flex flex-col gap-1.5 rounded-lg border border-stroke bg-content/[0.02] px-3 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-content">
                      {rt.label}
                    </span>
                    {rt.managedPath ? (
                      <>
                      <span className="tm-chip">{t("crew.runtime.managedBadge")}</span>
                      {rt.installed && loadProviderBinaryPath(rt.providerId as ConfigurableBinaryProvider)!==rt.managedPath && <button className="tm-btn tm-btn--sm" type="button" onClick={()=>{
                        if(saveProviderBinaryPath(rt.providerId as ConfigurableBinaryProvider,rt.managedPath))setNotice("Restart VibeGrid to use the managed "+rt.label+" binary.");
                        else setDrawerError("Could not save provider path.");
                      }}>Use after restart</button>}
                      </>
                    ) : null}
                  </div>
                  {isBinaryInstallable && (!rt.installed || rt.managedPath || managed.includes(rt.providerId)) && <label className="flex items-center gap-1 text-[11px]">
                    <input type="checkbox" checked={managed.includes(rt.providerId)} disabled={installingId!==null} onChange={e=>{
                      const enabled=e.currentTarget.checked;
                      try{setManagedProvider(rt.providerId,enabled);setManaged(managedProviders());}
                      catch{setDrawerError("Could not save automatic updates.");return;}
                      if(enabled && shouldInstall(rt))void handleInstall(rt);
                    }}/>
                    Install now and update managed CLI at startup
                  </label>}
                  {managed.includes(rt.providerId)&&lastUpdateFailed(rt.providerId)&&<small role="status">Automatic install failed. Retry manually.</small>}
                  <div className="truncate text-[11px] text-content-muted">
                    {rt.installed
                      ? isUpdateAvailable && rt.version && rt.latestVersion
                        ? t("crew.runtime.latestVersionLabel", {
                            current: rt.version,
                            latest: rt.latestVersion,
                          })
                        : t("crew.runtime.versionLabel", {
                            version: rt.version ?? "installed",
                          })
                      : t("crew.runtime.notDetected")}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {rt.installed && isUpdateAvailable ? (
                    <>
                      <span className="tm-chip tm-chip--waiting">
                        {t("crew.runtime.statusUpdateAvailable")}
                      </span>
                      {isBinaryInstallable ? (
                        <button
                          type="button"
                          className="tm-btn tm-btn--sm tm-btn--ghost"
                          disabled={installingId !== null}
                          onClick={() => void handleInstall(rt)}
                        >
                          {isInstallingThis
                            ? t("crew.runtime.actionInstalling")
                            : t("crew.runtime.actionUpdate")}
                        </button>
                      ) : null}
                    </>
                  ) : rt.installed ? (
                    <span className="tm-chip tm-chip--done">
                      {t("crew.runtime.statusReady")}
                    </span>
                  ) : isBinaryInstallable ? (
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      disabled={installingId !== null}
                      onClick={() => void handleInstall(rt)}
                    >
                      {isInstallingThis
                        ? t("crew.runtime.actionInstalling")
                        : t("crew.runtime.actionInstall")}
                    </button>
                  ) : isExplicitUnavailable ? (
                    <>
                      <span className="tm-chip">{t("crew.runtime.statusUnavailable")}</span>
                      {rt.installCommand ? (
                        <button
                          type="button"
                          className="tm-btn tm-btn--sm tm-btn--ghost"
                          onClick={() => void handleCopyInstallCmd(rt)}
                        >
                          {t("crew.runtime.actionCopyCmd")}
                        </button>
                      ) : null}
                    </>
                  ) : isLegacyNotInstalled ? (
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      onClick={() => void handleCopyInstallCmd(rt)}
                    >
                      {t("crew.runtime.actionCopyCmd")}
                    </button>
                  ) : null}
                </div>
              </div>

              {progress ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-content-muted">
                    <span>{t(PHASE_KEYS[progress.phase] ?? "crew.runtime.phase.downloading")}</span>
                    <span>{pct}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={t("crew.runtime.progressAria", { label: rt.label })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    className="h-1.5 w-full overflow-hidden rounded-full bg-content/10"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {!rt.installed && isExplicitUnavailable && rt.installReason ? (
                <div className="text-[11px] text-content-muted">
                  <span>{rt.installReason}</span>
                  {isSafeHttpsUrl(rt.sourceUrl) ? (
                    <>
                      {" "}
                      <a
                        href={rt.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:text-content"
                      >
                        {t("crew.runtime.sourceLink")}
                      </a>
                    </>
                  ) : null}
                </div>
              ) : null}

              {sanitizedCardError ? (
                <div className="text-[11px] text-danger-fg">{sanitizedCardError}</div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="text-[11.5px] font-medium text-content">
          {t("crew.runtime.localServersTitle")}
        </div>
        {servers.map((srv) => (
          <div
            key={srv.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stroke bg-content/[0.02] px-3 py-2 text-[12px]"
          >
            <div>
              <span className="font-medium text-content">{srv.label}</span>
              {srv.models.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {srv.models.slice(0, 6).map((m) => (
                    <span key={m} className="tm-chip">
                      {m}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <span className={`tm-chip ${srv.reachable ? "tm-chip--done" : ""}`}>
              {srv.reachable
                ? t("crew.runtime.serverOnline", { count: srv.models.length })
                : t("crew.runtime.serverOffline")}
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-stroke bg-content/[0.02] p-3">
        <div>
          <div className="text-[12px] font-medium text-content">
            {t("crew.runtime.customEndpointTitle")}
          </div>
          <div className="text-[11px] text-content-muted">
            {t("crew.runtime.customEndpointDesc")}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
            {t("crew.runtime.endpointLabelField")}
            <input
              className="tm-input"
              data-custom-endpoint-field="label"
              placeholder={t("crew.runtime.endpointLabelPlaceholder")}
              value={endpointLabel}
              onChange={(e) => setEndpointLabel(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
            {t("crew.runtime.endpointBaseUrlField")}
            <input
              className="tm-input"
              data-custom-endpoint-field="baseUrl"
              placeholder={t("crew.runtime.endpointBaseUrlPlaceholder")}
              value={endpointBaseUrl}
              onChange={(e) => {
                setEndpointBaseUrl(e.target.value);
                setEndpointErrorKey(null);
              }}
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
          {t("crew.runtime.endpointApiKeyField")}
          <input
            className="tm-input font-mono text-[11.5px]"
            data-custom-endpoint-field="apiKeyVaultRef"
            placeholder={t("crew.runtime.endpointApiKeyPlaceholder")}
            value={endpointApiKeyVaultRef}
            onChange={(e) => {
              setEndpointApiKeyVaultRef(e.target.value);
              setEndpointErrorKey(null);
            }}
          />
        </label>

        {endpointErrorKey ? (
          <div role="alert" className="text-[11.5px] text-danger-fg">
            {t(endpointErrorKey)}
          </div>
        ) : null}

        {endpointSavedMsg ? (
          <div className="text-[11.5px] text-content-muted">{endpointSavedMsg}</div>
        ) : null}

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-custom-endpoint-save
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={handleSaveEndpoint}
          >
            {t("crew.runtime.endpointSave")}
          </button>
          <button
            type="button"
            data-custom-endpoint-clear
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={handleClearEndpoint}
          >
            {t("crew.runtime.endpointClear")}
          </button>
        </div>
      </div>
    </div>
  );
}
