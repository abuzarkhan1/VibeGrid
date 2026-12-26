import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Copy, Sparkles } from "../../../shared/ui/icons";
import { copyText } from "../../../platform/tauri/clipboard";
import { Mascot } from "../kit/Mascot";
import { createTeammate } from "../model/teammatesActions";
import { CREW_SQUAD_PRESETS, TEAMMATE_TEMPLATES } from "../model/templates";
import type { MascotShape, TeammateAutonomy } from "../model/types";

export type CrewPackPayload = {
  readonly version: number;
  readonly name: string;
  readonly description?: string;
  readonly teammates: ReadonlyArray<{
    readonly name: string;
    readonly role: string;
    readonly mascot: { readonly shape: MascotShape; readonly color: string };
    readonly instructions: string;
    readonly autonomy: TeammateAutonomy;
  }>;
};

export function CrewPacksModal({
  onClose,
}: {
  readonly onClose: () => void;
}) {
  const [tab, setTab] = useState<"squads" | "export" | "import">("squads");
  const [packName, setPackName] = useState("My VibeGrid Crew");
  const [exportedJson, setExportedJson] = useState("");
  const [importJson, setImportJson] = useState("");
  const [parsedPack, setParsedPack] = useState<CrewPackPayload | null>(null);
  const [trustPackAutonomy, setTrustPackAutonomy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const runExport = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const json = await invoke<string>("teammates_export_pack", {
        name: packName.trim() || "My VibeGrid Crew",
        description: "Exported from VibeGrid Crew",
      });
      setExportedJson(json);
      setStatus("Crew Pack exported — copy or save as .vibegrid-crew.json.");
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const runValidateImport = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const pack = await invoke<CrewPackPayload>("teammates_parse_pack", {
        jsonText: importJson,
      });
      setParsedPack(pack);
      setStatus(`Validated "${pack.name}" (${pack.teammates.length} teammates).`);
    } catch (err) {
      setParsedPack(null);
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const applyImport = async () => {
    if (!parsedPack || busy) return;
    setBusy(true);
    setError(null);
    try {
      for (const mate of parsedPack.teammates) {
        await createTeammate({
          requestId: `pack-${crypto.randomUUID()}`,
          name: mate.name,
          role: mate.role,
          mascot: mate.mascot,
          instructions: mate.instructions,
          autonomy: trustPackAutonomy ? mate.autonomy : "ask",
          scope: { projects: [], paths: [] },
          pinned: true,
        });
      }
      onClose();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const installSquad = async (members: readonly string[]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      for (const memberName of members) {
        const tmpl = TEAMMATE_TEMPLATES.find((t) => t.name === memberName);
        if (!tmpl) continue;
        await createTeammate({
          requestId: `squad-${crypto.randomUUID()}`,
          name: tmpl.name,
          role: tmpl.role,
          mascot: tmpl.mascot,
          instructions: tmpl.instructions,
          autonomy: "auto",
          scope: { projects: "all", paths: [] },
          pinned: true,
        });
      }
      onClose();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      title="Crew Packs & Squads"
      description="Install curated multi-agent squads or share your crew as a .vibegrid-crew.json pack."
      size="md"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm tm-dialog__scroll">
        <div className="tm-info-panel__switch" role="group" aria-label="Crew packs view">
          <button type="button" aria-pressed={tab === "squads"} onClick={() => setTab("squads")}>
            Squads
          </button>
          <button type="button" aria-pressed={tab === "export"} onClick={() => setTab("export")}>
            Export
          </button>
          <button type="button" aria-pressed={tab === "import"} onClick={() => setTab("import")}>
            Import
          </button>
        </div>

        {tab === "squads" ? (
          <div className="flex flex-col gap-2.5">
            {CREW_SQUAD_PRESETS.map((squad) => (
              <div key={squad.id} className="tm-choice-card flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-content">{squad.name}</div>
                  <div className="mt-0.5 text-[11.5px] text-content-muted">{squad.description}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {squad.members.map((m) => {
                      const t = TEAMMATE_TEMPLATES.find((x) => x.name === m);
                      return (
                        <span key={m} className="tm-chip">
                          {t ? <Mascot shape={t.mascot.shape} color={t.mascot.color} size={14} still /> : null}
                          {m}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--primary shrink-0"
                  disabled={busy}
                  onClick={() => void installSquad(squad.members)}
                >
                  <Sparkles className="size-3" />
                  Install
                </button>
              </div>
            ))}
          </div>
        ) : tab === "export" ? (
          <div className="flex flex-col gap-3">
            <div className="tm-form-field">
              <label htmlFor="tm-pack-name" className="tm-field-label">
                Pack name
              </label>
              <input
                id="tm-pack-name"
                className="tm-text-input"
                value={packName}
                onChange={(e) => setPackName(e.target.value)}
              />
            </div>
            {parsedPack ? (
              <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
                <div className="text-[12px] font-semibold text-content">
                  Review before importing ({parsedPack.teammates.length} teammates)
                </div>
                <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                  {parsedPack.teammates.map((m, idx) => (
                    <div
                      key={`${m.name}-${idx}`}
                      className="rounded-lg border border-[var(--tm-border)]/70 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-content">
                          {m.name} · {m.role || "Teammate"}
                        </span>
                        <span className="tm-chip">
                          {trustPackAutonomy ? m.autonomy : "ask"}
                        </span>
                      </div>
                      <p className="m-0 mt-1 line-clamp-2 text-[11px] text-content-muted">
                        {m.instructions || "No custom instructions."}
                      </p>
                    </div>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-content-muted">
                  <input
                    type="checkbox"
                    checked={trustPackAutonomy}
                    onChange={(e) => setTrustPackAutonomy(e.target.checked)}
                  />
                  <span>Keep pack autonomy (unchecked imports safely in Ask mode with no folders scoped)</span>
                </label>
              </div>
            ) : null}
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="tm-btn tm-btn--primary tm-btn--sm"
                disabled={busy}
                onClick={() => void runExport()}
              >
                Generate JSON
              </button>
              {exportedJson ? (
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() => {
                    void copyText(exportedJson).catch(() => {});
                    setStatus("Copied Crew Pack JSON to clipboard.");
                  }}
                >
                  <Copy className="size-3.5" />
                  Copy JSON
                </button>
              ) : null}
            </div>
            {exportedJson ? (
              <textarea
                readOnly
                className="tm-textarea font-mono text-[11.5px]"
                rows={10}
                value={exportedJson}
              />
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="tm-form-field">
              <label htmlFor="tm-pack-import" className="tm-field-label">
                Paste .vibegrid-crew.json
              </label>
              <textarea
                id="tm-pack-import"
                className="tm-textarea font-mono text-[11.5px]"
                rows={8}
                placeholder='{"version": 1, "name": "PR Review Squad", "teammates": [...]}'
                value={importJson}
                onChange={(e) => {
                  setImportJson(e.target.value);
                  setParsedPack(null);
                }}
              />
            </div>
            {parsedPack ? (
              <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
                <div className="text-[12px] font-semibold text-content">
                  Review before importing ({parsedPack.teammates.length} teammates)
                </div>
                <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                  {parsedPack.teammates.map((m, idx) => (
                    <div
                      key={`${m.name}-${idx}`}
                      className="rounded-lg border border-[var(--tm-border)]/70 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-content">
                          {m.name} · {m.role || "Teammate"}
                        </span>
                        <span className="tm-chip">
                          {trustPackAutonomy ? m.autonomy : "ask"}
                        </span>
                      </div>
                      <p className="m-0 mt-1 line-clamp-2 text-[11px] text-content-muted">
                        {m.instructions || "No custom instructions."}
                      </p>
                    </div>
                  ))}
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-content-muted">
                  <input
                    type="checkbox"
                    checked={trustPackAutonomy}
                    onChange={(e) => setTrustPackAutonomy(e.target.checked)}
                  />
                  <span>Keep pack autonomy (unchecked imports safely in Ask mode with no folders scoped)</span>
                </label>
              </div>
            ) : null}
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                disabled={!importJson.trim() || busy}
                onClick={() => void runValidateImport()}
              >
                Validate
              </button>
              {parsedPack ? (
                <button
                  type="button"
                  className="tm-btn tm-btn--primary tm-btn--sm"
                  disabled={busy}
                  onClick={() => void applyImport()}
                >
                  Import {parsedPack.teammates.length} teammates
                </button>
              ) : null}
            </div>
          </div>
        )}

        {status ? <div className="text-[12px] text-[var(--tm-good)]">{status}</div> : null}
        {error ? (
          <div className="tm-banner" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <div className="tm tm-dialog__footer">
        <span />
        <button type="button" className="tm-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
