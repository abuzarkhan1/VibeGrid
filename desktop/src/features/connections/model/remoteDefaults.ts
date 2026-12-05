// FILE: remoteDefaults.ts
// Purpose: A new chat on a connected computer starts from that computer's own
//          defaults. The host applies them itself when a command names no
//          provider; this helper is how the composer shows the same choice before
//          the first turn, so the user sees what will happen.
// Layer: Connections model (one host read)

import { remoteRequest } from "./connections";
import { REMOTE_PROVIDERS, type RemoteProvider } from "./protocol";

export type RemoteDefaults = {
  /** The host's default provider, when it names one it can actually run. */
  provider?: RemoteProvider;
  /** The host's default model, when it names one. */
  model?: string;
};

/** Read the defaults that computer applies to new work. Never throws: a host
 * too old to have them simply answers with nothing, which is also the answer. */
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

/**
 * What a new chat should start with. A draft the user has already shaped wins;
 * an untouched new chat takes that computer's default even when this desktop
 * had a model in mind, because "the defaults for new work here" is exactly the
 * setting that computer stored. Without `replaceInherited`, only an empty draft
 * is filled in.
 */
export function applyRemoteDefaults(
  current: { harness: RemoteProvider; model: string },
  defaults: RemoteDefaults,
  options: { replaceInherited?: boolean } = {},
): { harness: RemoteProvider; model: string } {
  if (!defaults.model) return current;
  if (current.model.trim() && !options.replaceInherited) return current;
  // A model id names its own provider, so the pair stays consistent even when
  // that computer stored a model without storing a provider beside it.
  const prefix = defaults.model.split(":")[0];
  const harness = REMOTE_PROVIDERS.includes(prefix as RemoteProvider)
    ? (prefix as RemoteProvider)
    : (defaults.provider ?? current.harness);
  return { harness, model: defaults.model };
}
