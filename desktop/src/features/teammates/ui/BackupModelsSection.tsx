import { useState } from "react";
import "../styles/teammates.css";
import { Plus, Trash2 } from "../../../shared/ui/icons";
import type { HarnessId } from "../../sessions/model/session";
import {
  loadBackupModels,
  saveBackupModels,
  type BackupModelEntry,
} from "../model/backupModels";

const HARNESS_CHOICES: readonly HarnessId[] = [
  "claude",
  "codex",
  "opencode",
  "cursor",
  "grok",
];

export function BackupModelsSection({
  teammateId,
}: {
  readonly teammateId: string;
}) {
  const [chain, setChain] = useState<BackupModelEntry[]>(() =>
    loadBackupModels(teammateId),
  );
  const [draftHarness, setDraftHarness] = useState<HarnessId>("claude");
  const [draftModel, setDraftModel] = useState("");

  const persist = (next: BackupModelEntry[]) => {
    setChain(next);
    saveBackupModels(teammateId, next);
  };

  const add = () => {
    const clean = draftModel.trim();
    if (!clean || chain.length >= 4) return;
    persist([...chain, { harness: draftHarness, model: clean }]);
    setDraftModel("");
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3">
      <div className="flex flex-col">
        <span className="text-[12.5px] font-semibold text-content">
          Backup / Fallback Models ({chain.length}/4)
        </span>
        <span className="text-[11px] text-content-muted">
          Auto-failover order when the primary model hits rate limits or quota
          caps.
        </span>
      </div>

      {chain.map((entry, idx) => (
        <div
          key={`${entry.harness}-${entry.model}-${idx}`}
          className="flex items-center justify-between gap-2 rounded-lg bg-content/[0.04] px-2.5 py-1.5 text-[12px]"
        >
          <span className="truncate font-mono text-content">
            {idx + 1}. {entry.harness} / {entry.model}
          </span>
          {([-1, 1] as const).map((step) => (
            <button
              type="button"
              key={step}
              className="tm-icon-btn size-6"
              disabled={!chain[idx + step]}
              aria-label={`Move ${entry.model} ${step < 0 ? "up" : "down"}`}
              onClick={() => {
                const next = [...chain];
                next.splice(idx, 1);
                next.splice(idx + step, 0, entry);
                persist(next);
              }}
            >
              {step < 0 ? "↑" : "↓"}
            </button>
          ))}
          <button
            type="button"
            className="tm-icon-btn size-6"
            aria-label={`Remove backup model ${entry.model}`}
            onClick={() => persist(chain.filter((_, i) => i !== idx))}
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      ))}

      {chain.length < 4 ? (
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Backup harness"
            className="tm-select"
            value={draftHarness}
            onChange={(e) => setDraftHarness(e.target.value as HarnessId)}
          >
            {HARNESS_CHOICES.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="tm-input flex-1 font-mono text-[12px]"
            placeholder="Model ID (e.g. claude-sonnet-4-5)"
            aria-label="Backup model ID"
            value={draftModel}
            onChange={(e) => setDraftModel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <button
            type="button"
            className="tm-btn tm-btn--sm"
            disabled={!draftModel.trim()}
            onClick={add}
          >
            <Plus className="size-3" />
            Add
          </button>
        </div>
      ) : null}
    </div>
  );
}
