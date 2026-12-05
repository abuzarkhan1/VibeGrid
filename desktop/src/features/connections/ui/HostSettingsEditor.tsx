// FILE: HostSettingsEditor.tsx
// Purpose: Edit the settings a connected computer owns — its default provider and
//          model, and whether it announces finished turns. These live on the host,
//          so every desktop connected to it sees the same values, and the host
//          applies them itself: a new session that names no provider takes these.
// Layer: Connections UI
// Exports: HostSettingsEditor

import { useEffect, useMemo, useState } from "react";
import { useHostSettings } from "../model/hostSettings";
import {
  HOST_CAPABILITY,
  hostCapabilityIssue,
} from "../model/remoteCapabilities";
import {
  REMOTE_PROVIDERS,
  type HostDescriptor,
  type HostModelCatalog,
  type RemoteMachine,
  type RemoteProvider,
} from "../model/protocol";

const input =
  "w-full rounded-lg border border-content/15 bg-content/3 px-3 py-2 text-[13px] outline-none focus:border-content/35";

/** A provider needs a model, so the model field states the `provider:model` shape. */
function modelHint(provider: RemoteProvider | undefined): string {
  return provider
    ? `The model a new turn starts with, as ${provider}:<model>.`
    : "The model a new turn starts with, as provider:model.";
}

export function HostSettingsEditor({
  machine,
  host,
  catalog,
}: {
  machine: RemoteMachine;
  /** The handshake answer, so the editor can say what the host supports. */
  host?: HostDescriptor;
  /** The host's model catalog, when it has been read. */
  catalog?: HostModelCatalog;
}) {
  const { settings, error, loading, save } = useHostSettings(machine.id);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  // The saved document is the starting point; edits stay local until saved.
  useEffect(() => {
    setDraft({
      defaultProvider: settings.defaultProvider ?? "",
      defaultModel: settings.defaultModel ?? "",
      notifyOnFinish: settings.notifyOnFinish ?? "",
    });
  }, [settings]);

  const issue = hostCapabilityIssue(
    host,
    HOST_CAPABILITY.hostDefaults,
    machine.name,
  );
  const announceIssue = hostCapabilityIssue(
    host,
    HOST_CAPABILITY.hostSettings,
    machine.name,
  );

  const providers = useMemo(() => {
    const advertised = host?.providers?.length
      ? host.providers
      : [...REMOTE_PROVIDERS];
    return advertised;
  }, [host?.providers]);

  const chosenProvider = providers.includes(
    draft.defaultProvider as RemoteProvider,
  )
    ? (draft.defaultProvider as RemoteProvider)
    : undefined;
  const models = chosenProvider
    ? (catalog?.models[chosenProvider] ?? [])
    : [];

  const changed = (["defaultProvider", "defaultModel", "notifyOnFinish"] as const).some(
    (key) => (draft[key] ?? "") !== (settings[key] ?? ""),
  );

  const submit = async () => {
    setSaving(true);
    setStatus("");
    try {
      const values: Record<string, string | null> = {};
      for (const key of [
        "defaultProvider",
        "defaultModel",
        "notifyOnFinish",
      ] as const) {
        if ((draft[key] ?? "") !== (settings[key] ?? ""))
          values[key] = draft[key] ?? "";
      }
      await save(values);
      setStatus("Saved on this computer.");
    } catch {
      // The hook keeps the host's message; nothing is claimed as saved.
      setStatus("");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="border-t border-stroke/60 px-4 py-3 text-[12px] text-content-muted">
        Reading settings from {machine.name}…
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="border-t border-stroke/60 px-4 py-3 text-[12px] leading-relaxed text-content/60"
      >
        Could not read {machine.name}’s settings: {error} Update the host, or
        reconnect, and try again.
      </div>
    );
  }

  return (
    <div
      data-host-settings={machine.id}
      className="flex flex-col gap-3 border-t border-stroke/60 px-4 py-4"
    >
      <div className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-content/80">
          Defaults for new work on {machine.name}
        </span>
        <span className="text-[11px] leading-relaxed text-content-muted">
          Used when a new chat has no provider selected.
        </span>
      </div>

      {issue ? (
        <p
          role="status"
          data-host-settings-issue={machine.id}
          className="text-[11px] leading-relaxed text-content-muted"
        >
          {issue.message}
        </p>
      ) : null}

      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-content/80">
          Default provider
        </span>
        <select
          className={input}
          data-setting-id={`host-${machine.id}-defaultProvider`}
          value={chosenProvider ?? ""}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              defaultProvider: event.target.value,
            }))
          }
        >
          <option value="">This computer’s own choice</option>
          {providers.map((provider) => (
            <option key={provider} value={provider}>
              {provider}
            </option>
          ))}
        </select>
        <span className="text-[11px] leading-relaxed text-content-muted">
          The provider a new turn starts with on this machine.
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-content/80">
          Default model
        </span>
        <input
          className={input}
          data-setting-id={`host-${machine.id}-defaultModel`}
          list={`host-models-${machine.id}`}
          value={draft.defaultModel ?? ""}
          placeholder={chosenProvider ? `${chosenProvider}:…` : "provider:model"}
          spellCheck={false}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              defaultModel: event.target.value,
            }))
          }
        />
        {models.length > 0 ? (
          <datalist id={`host-models-${machine.id}`}>
            {models.map((model) => (
              <option key={model.id} value={model.id} />
            ))}
          </datalist>
        ) : null}
        <span className="text-[11px] leading-relaxed text-content-muted">
          {modelHint(chosenProvider)} Leave either field empty to use this
          computer’s own choice.
        </span>
      </label>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="size-3.5"
          data-setting-id={`host-${machine.id}-notifyOnFinish`}
          checked={(draft.notifyOnFinish ?? "").toLowerCase() === "true"}
          disabled={announceIssue !== null}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              notifyOnFinish: event.target.checked ? "true" : "false",
            }))
          }
        />
        <span className="text-[12px] font-medium text-content/80">
          Announce finished turns
        </span>
      </label>
      <span className="text-[11px] leading-relaxed text-content/40">
        {announceIssue
          ? announceIssue.message
          : `Connected desktops notify you when a turn settles on ${machine.name}, even while you are looking elsewhere.`}
      </span>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!changed || saving}
          onClick={() => void submit()}
          className="rounded-lg bg-selection px-3 py-1.5 text-[12px] font-medium hover:bg-selection-hover disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save on this computer"}
        </button>
        {status ? (
          <span role="status" className="text-[12px] text-content-muted">
            {status}
          </span>
        ) : null}
      </div>
    </div>
  );
}
