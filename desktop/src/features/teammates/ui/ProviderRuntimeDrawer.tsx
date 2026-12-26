import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { copyText } from "../../../platform/tauri/clipboard";
import "../styles/teammates.css";

const INSTALL_COMMANDS: Record<string, string> = {
  claude: "npm install -g @anthropic-ai/claude-code",
  codex: "npm install -g @openai/codex",
  gemini: "npm install -g @google/gemini-cli",
  opencode: "curl -fsSL https://opencode.ai/install | bash",
};

export type ProviderRuntimeStatus = {
  readonly providerId: string;
  readonly label: string;
  readonly binary: string;
  readonly installed: boolean;
  readonly version: string | null;
  readonly managedPath: string | null;
  readonly status: "ready" | "not-installed" | "update-available";
};

export type LocalModelServer = {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly reachable: boolean;
  readonly models: readonly string[];
};

const CUSTOM_ENDPOINT_KEY = "vibegrid:crew-custom-openai-endpoint:v1";

export function ProviderRuntimeDrawer({
  initialRuntimes,
  initialLocalServers,
  autoScan = false,
}: {
  readonly initialRuntimes?: readonly ProviderRuntimeStatus[];
  readonly initialLocalServers?: readonly LocalModelServer[];
  readonly autoScan?: boolean;
}) {
  const [runtimes, setRuntimes] = useState<readonly ProviderRuntimeStatus[]>(
    initialRuntimes ?? [],
  );
  const [servers, setServers] = useState<readonly LocalModelServer[]>(
    initialLocalServers ?? [],
  );
  const [loading, setLoading] = useState(false);
  const [installMsg, setInstallMsg] = useState<string | null>(null);
  const [customEndpoint, setCustomEndpoint] = useState(() => {
    try {
      return localStorage.getItem(CUSTOM_ENDPOINT_KEY) ?? "";
    } catch {
      return "";
    }
  });

  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      const [probed, local] = await Promise.all([
        invoke<ProviderRuntimeStatus[]>("provider_runtime_probe"),
        invoke<LocalModelServer[]>("provider_runtime_detect_local_servers"),
      ]);
      if (Array.isArray(probed)) setRuntimes(probed);
      if (Array.isArray(local)) setServers(local);
      setInstallMsg(null);
    } catch (err) {
      setInstallMsg(`Scan failed: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoScan && !initialRuntimes && !initialLocalServers) {
      void refresh();
    }
  }, [autoScan, initialRuntimes, initialLocalServers, refresh]);

  const handleInstall = async (providerId: string) => {
    const cmd = INSTALL_COMMANDS[providerId] ?? `Install ${providerId} CLI on your PATH`;
    await copyText(cmd).catch(() => {});
    setInstallMsg(`Copied install command: ${cmd}`);
  };

  return (
    <div className="tm flex flex-col gap-3 rounded-xl border border-stroke bg-surface p-3.5" data-provider-runtime-drawer>
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-ui font-medium text-content">Managed provider CLIs & local models</div>
          <div className="text-ui-sm text-content-muted">
            Detects installed CLI runtimes, Ollama (11434), LM Studio (1234), and custom OpenAI-compatible servers.
          </div>
        </div>
        <button
          type="button"
          className="h-7 rounded-lg border border-stroke bg-surface px-2.5 text-[12px] text-content hover:border-content/25"
          disabled={loading}
          onClick={() => void refresh()}
        >
          {loading ? "Scanning…" : "Rescan"}
        </button>
      </div>

      {installMsg ? (
        <div className="rounded-lg border border-stroke bg-content/[0.04] px-2.5 py-1.5 text-[11.5px] text-content-muted">
          {installMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {runtimes.map((rt) => (
          <div
            key={rt.providerId}
            className="flex items-center justify-between gap-2 rounded-lg border border-stroke bg-content/[0.02] px-3 py-2"
          >
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-medium text-content">{rt.label}</div>
              <div className="truncate text-[11px] text-content-muted">
                {rt.installed ? `v${rt.version ?? "installed"}` : "Not detected on PATH"}
              </div>
            </div>
            {rt.installed ? (
              <span className="tm-chip tm-chip--done">Ready</span>
            ) : (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost"
                onClick={() => void handleInstall(rt.providerId)}
              >
                Copy install cmd
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="text-[11.5px] font-medium text-content">Local model servers</div>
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
              {srv.reachable ? `Online (${srv.models.length})` : "Offline"}
            </span>
          </div>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
        Custom OpenAI-compatible base URL
        <input
          className="tm-input"
          placeholder="http://127.0.0.1:8080/v1"
          value={customEndpoint}
          onChange={(e) => {
            setCustomEndpoint(e.target.value);
            try {
              localStorage.setItem(CUSTOM_ENDPOINT_KEY, e.target.value);
            } catch {
            }
          }}
        />
      </label>
    </div>
  );
}
