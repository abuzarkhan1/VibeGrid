import { remoteRequest } from "./connections";
import { REMOTE_PROVIDERS, type RemoteProvider } from "./protocol";

export type RemoteDefaults = {
  provider?: RemoteProvider;
  model?: string;
};

export async function remoteDefaults(machineId: string): Promise<RemoteDefaults> {
  try {
    const reply = await remoteRequest<{ settings?: Record<string, string> }>(
      machineId,
      "settings.get",
      {},
    );
    const provider = (reply?.settings?.defaultProvider ?? "").trim();
    const model = (reply?.settings?.defaultModel ?? "").trim();
    return {
      ...(REMOTE_PROVIDERS.includes(provider as RemoteProvider)
        ? { provider: provider as RemoteProvider }
        : {}),
      ...(model ? { model } : {}),
    };
  } catch {
    return {};
  }
}

export function applyRemoteDefaults(
  current: { harness: RemoteProvider; model: string },
  defaults: RemoteDefaults,
  options: { replaceInherited?: boolean } = {},
): { harness: RemoteProvider; model: string } {
  if (!defaults.model) return current;
  if (current.model.trim() && !options.replaceInherited) return current;
  const prefix = defaults.model.split(":")[0];
  const harness = REMOTE_PROVIDERS.includes(prefix as RemoteProvider)
    ? (prefix as RemoteProvider)
    : (defaults.provider ?? current.harness);
  return { harness, model: defaults.model };
}
