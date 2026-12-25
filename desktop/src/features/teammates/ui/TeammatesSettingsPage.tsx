import { useState } from "react";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Segmented } from "../../../shared/ui/Segmented";
import type { RecentProject } from "../../projects/model/recents";
import {
  Group,
  Row,
  Toggle,
} from "../../settings/ui/settingsPrimitives";
import { Mascot } from "../kit/Mascot";
import { moodForStatus } from "../kit/mood";
import { updateTeammateSettings } from "../model/teammatesActions";
import {
  updateTeammatesState,
  useTeammatesState,
} from "../model/teammatesStore";
import type {
  TeammateRecapMode,
  UpdateTeammateSettingsInput,
} from "../model/types";
import { NewTeammateDialog } from "./NewTeammateDialog";
import { TeammateSheet } from "./TeammateSheet";
import { CrewPacksModal } from "./CrewPacksModal";

const PARALLEL_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1);

export function clampParallelTasks(value: number): number {
  if (!Number.isFinite(value)) return 8;
  return Math.min(12, Math.max(1, Math.round(value)));
}

export function TeammatesSettingsPage({
  recents,
  cwd,
}: {
  recents: readonly RecentProject[];
  cwd?: string | undefined;
}) {
  const state = useTeammatesState();
  const settings = state.settings;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [packsOpen, setPacksOpen] = useState(false);

  const applyPatch = (patch: UpdateTeammateSettingsInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void updateTeammateSettings(patch)
      .then((saved) => {
        updateTeammatesState((prev) => ({
          ...prev,
          settings: saved ?? { ...prev.settings, ...patch },
        }));
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="pb-8">
      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-stroke bg-surface px-3 py-2 text-ui text-danger-fg"
        >
          {error}
        </div>
      ) : null}
      <Group
        id="crew-roster"
        title="Teammates"
        description="The Lead and specialists in your Crew. Edit their role, model, scope, and watches, or add a new teammate."
        layout="cards"
        action={
          <div className="flex items-center gap-2">
            <SecondaryButton onClick={() => setPacksOpen(true)} disabled={busy}>
              Packs…
            </SecondaryButton>
            <SecondaryButton onClick={() => setCreating(true)} disabled={busy}>
              New…
            </SecondaryButton>
          </div>
        }
      >
        {state.profiles.length === 0 ? (
          <div className="rounded-xl border border-stroke bg-surface px-4 py-3 text-ui text-content-muted">
            No teammates yet. Start with the Lead or create a specialist with New…
          </div>
        ) : (
          state.profiles.map((profile) => (
            <div
              key={profile.id}
              data-teammate-card={profile.id}
              className="flex items-center gap-3 rounded-xl border border-stroke bg-surface px-4 py-3"
            >
              <Mascot
                shape={profile.mascot.shape}
                color={profile.mascot.color}
                size="row"
                mood={moodForStatus(profile.status)}
                kind={profile.kind}
                seed={profile.id}
                main={profile.kind === "main"}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-ui font-medium text-content">
                    {profile.name}
                  </span>
                  {profile.kind === "main" ? (
                    <span className="rounded bg-accent/10 px-1.5 py-0.5 text-ui-xs text-accent">
                      Lead
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-ui-sm text-content-muted">
                  {profile.role || "Teammate"} · {profile.status}
                </p>
              </div>
              <SecondaryButton
                onClick={() => setEditingId(profile.id)}
                aria-label={`Edit ${profile.name}`}
              >
                Edit
              </SecondaryButton>
            </div>
          ))
        )}
      </Group>

      <Group
        title="Crew behavior"
        description="How teammates report finished work, message other chats, verify merges, and run tasks in parallel."
      >
        <Row
          id="crew-recap"
          label="Recap"
          description="Choose whether a finished request lands as one combined recap in chat or a line per completed task."
        >
          <Segmented<TeammateRecapMode>
            label="Recap"
            value={settings.recapMode}
            optionIdPrefix="crew-recap"
            onChange={(value) => applyPatch({ recapMode: value })}
            options={[
              { value: "request", label: "One recap per request" },
              { value: "task", label: "One line per task" },
            ]}
          />
        </Row>
        <Row
          id="crew-control-without-asking"
          label="Control chats without asking"
          description="Let an active human-requested teammate send messages to other chats without a confirmation prompt first."
        >
          <Toggle
            label="Control chats without asking"
            on={settings.controlWithoutAsking}
            disabled={busy}
            onChange={(on) => applyPatch({ controlWithoutAsking: on })}
          />
        </Row>
        <Row
          id="crew-merge-proof"
          label="Merge proof"
          description="Require teammates to record proof from checks and diffs before marking a merge-ready task complete."
        >
          <Toggle
            label="Merge proof"
            on={settings.mergeProofEnabled}
            disabled={busy}
            onChange={(on) => applyPatch({ mergeProofEnabled: on })}
          />
        </Row>
        <Row
          id="crew-parallel-tasks"
          label="Parallel tasks"
          description="How many worker tasks a Crew turn may run at the same time (1–12)."
        >
          <select
            aria-label="Parallel tasks"
            value={clampParallelTasks(settings.maxParallelTasks)}
            disabled={busy}
            onChange={(event) =>
              applyPatch({
                maxParallelTasks: clampParallelTasks(Number(event.target.value)),
              })
            }
            className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content transition-colors hover:border-content/20 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            {PARALLEL_OPTIONS.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </Row>
        <Row
          id="crew-floating-tray"
          label="Menu bar floating chat"
          description="Show the floating chat icon in the macOS menu bar and include teammates in the floating panel roster."
        >
          <Toggle
            label="Menu bar floating chat"
            on={settings.floatingTrayEnabled}
            disabled={busy}
            onChange={(on) => applyPatch({ floatingTrayEnabled: on })}
          />
        </Row>
      </Group>

      {editingId ? (
        <TeammateSheet
          profileId={editingId}
          recents={recents}
          cwd={cwd}
          onClose={() => setEditingId(null)}
        />
      ) : null}
      {creating ? (
        <NewTeammateDialog
          recents={recents}
          onClose={() => setCreating(false)}
          onCreated={() => setCreating(false)}
        />
      ) : null}
      {packsOpen ? <CrewPacksModal onClose={() => setPacksOpen(false)} /> : null}
    </div>
  );
}
