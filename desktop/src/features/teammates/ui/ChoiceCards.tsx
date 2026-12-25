import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Mascot } from "../kit/Mascot";
import type {
  MascotShape,
  TeammateCard,
  TeammateMascot,
  TeammateProfile,
} from "../model/types";
import { openTeammateUi } from "../model/teammateUiBus";
import { refreshTeammates, useTeammatesState } from "../model/teammatesStore";

type DraftItem = {
  name: string;
  role?: string;
  mascot?: TeammateMascot;
  scope?: unknown;
};

function draftsOf(card: TeammateCard): DraftItem[] {
  const raw = card.payload.drafts;
  if (!Array.isArray(raw)) return [];
  return raw.filter((d): d is DraftItem => !!d && typeof (d as DraftItem).name === "string");
}

function shapeOf(value: unknown, fallback: MascotShape = "circle"): MascotShape {
  return typeof value === "string" && value ? (value as MascotShape) : fallback;
}

function cardAction(cardId: string, optionId: string, extra?: Record<string, unknown>) {
  return invoke<TeammateCard>("teammates_card_action", {
    cardId,
    optionId,
    payload: extra ?? null,
  });
}

export function MateCreatedCard({
  card,
  teammate,
}: {
  readonly card: TeammateCard;
  readonly teammate?: TeammateProfile | undefined;
}) {
  const profileId =
    typeof card.payload.profileId === "string"
      ? card.payload.profileId
      : (card.payload.teammateId as string | undefined) ?? card.teammateId ?? "";
  const name =
    typeof card.payload.name === "string"
      ? card.payload.name
      : teammate?.name ?? "Teammate";
  const role =
    typeof card.payload.role === "string" ? card.payload.role : (teammate?.role ?? "");
  const mascot = (card.payload.mascot as TeammateMascot | undefined) ?? teammate?.mascot;
  const openTarget = () => {
    if (profileId) openTeammateUi(profileId);
  };
  return (
    <div className="tm-card my-2">
      <div className="flex items-center gap-3">
        <Mascot
          shape={shapeOf(mascot?.shape)}
          color={mascot?.color ?? "#2fb36b"}
          size={44}
          seed={profileId || name}
          mood="happy"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-content">{name}</span>
            <span className="tm-chip tm-chip--done">Created</span>
          </div>
          {role ? <div className="truncate text-[12px] text-content-muted">{role}</div> : null}
        </div>
        <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" onClick={openTarget}>
          Open →
        </button>
      </div>
    </div>
  );
}

export function ChoiceCards({
  card,
  onOpenMergeProof,
  onOpenTask,
}: {
  readonly card: TeammateCard;
  readonly onOpenMergeProof?: ((card: TeammateCard) => void) | undefined;
  readonly onOpenTask?: ((taskId: string) => void) | undefined;
}) {
  const state = useTeammatesState();
  const suggestions = draftsOf(card);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (card.kind === "created") {
    return <MateCreatedCard card={card} />;
  }

  if (card.resolvedAt) {
    return (
      <div className="tm-card my-2 flex items-center justify-between gap-3 px-3 py-2.5 text-[12.5px]">
        <span className="min-w-0 flex-1 truncate text-content-muted">
          {card.label || resolvedFallbackLabel(card)}
        </span>
        <span className="tm-chip">{card.optionId === "dismiss" || card.optionId === "not-now" ? "Dismissed" : "Done"}</span>
      </div>
    );
  }

  const run = (optionId: string, extra?: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    cardAction(card.cardId, optionId, extra)
      .then(() => refreshTeammates())
      .catch((err: unknown) =>
        setError(String(err instanceof Error ? err.message : err)),
      )
      .finally(() => setBusy(false));
  };

  if (card.kind === "mate-suggestions") {
    const chosen = suggestions.filter((d) => selected[d.name] ?? true);
    return (
      <div className="tm-card my-2">
        <div className="tm-card__head">
          <div className="min-w-0 flex-1">
            <div className="tm-card__title-text">Suggested teammates for this project</div>
            <div className="tm-card__meta">Pick the roles you want. Each gets its own isolated session.</div>
          </div>
        </div>
        {suggestions.length > 0 ? (
          <div className="space-y-1.5">
            {suggestions.map((draft) => {
              const checked = selected[draft.name] ?? true;
              const m = draft.mascot;
              return (
                <label
                  key={draft.name}
                  className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--tm-border)] px-2.5 py-2"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setSelected((prev) => ({ ...prev, [draft.name]: e.target.checked }))}
                  />
                  <Mascot
                    shape={shapeOf(m?.shape)}
                    color={m?.color ?? "#2fb36b"}
                    size={26}
                    still
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium text-content">{draft.name}</span>
                    <span className="block text-[11.5px] text-content-muted">{draft.role || "Specialist"}</span>
                  </span>
                </label>
              );
            })}
          </div>
        ) : (
          <p className="m-0 text-[12px] text-content-muted">
            {String(card.payload.message || "No new teammate suggestions right now.")}
          </p>
        )}
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel={`Create selected (${chosen.length})`}
          confirmDisabled={busy || chosen.length === 0}
          onConfirm={() =>
            run("create", {
              selected: chosen.map((d) => ({ ...d })),
            })
          }
          onCancel={() => run("dismiss")}
        />
      </div>
    );
  }

  if (card.kind === "mate-proposal") {
    const name = String(card.payload.name || "New teammate");
    const role = String(card.payload.role || "");
    const reason = typeof card.payload.reason === "string" ? card.payload.reason : null;
    return (
      <div className="tm-card my-2">
        <div className="tm-card__title">{name}</div>
        {role ? <div className="tm-card__sub">{role}</div> : null}
        {reason ? <p className="m-0 text-[12px] text-content-muted">{reason}</p> : null}
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel="Create teammate"
          onConfirm={() => run("create")}
          onCancel={() => run("dismiss")}
          cancelLabel="Not now"
        />
      </div>
    );
  }

  if (card.kind === "delegation-start") {
    const delegationId = String(card.payload.delegationId || "");
    const brief = String(card.payload.brief || card.payload.title || "");
    const toName = String(card.payload.toName || card.payload.mateName || "teammate");
    return (
      <div className="tm-card my-2">
        <div className="tm-card__title">Ask {toName} to start?</div>
        {brief ? <p className="tm-card__summary line-clamp-3">{brief}</p> : null}
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel="Start"
          onConfirm={() => {
            if (!delegationId) return;
            setBusy(true);
            setError(null);
            invoke("teammates_delegation_start", { delegationId, start: true })
              .then(() => refreshTeammates())
              .catch((err: unknown) =>
                setError(String(err instanceof Error ? err.message : err)),
              )
              .finally(() => setBusy(false));
          }}
          onCancel={() => {
            if (!delegationId) return;
            setBusy(true);
            setError(null);
            invoke("teammates_delegation_start", { delegationId, start: false })
              .then(() => refreshTeammates())
              .catch((err: unknown) =>
                setError(String(err instanceof Error ? err.message : err)),
              )
              .finally(() => setBusy(false));
          }}
          cancelLabel="Not now"
        />
      </div>
    );
  }

  if (card.kind === "git-init") {
    const path = String(card.payload.path || "");
    return (
      <div className="tm-card my-2">
        <div className="tm-card__title">Initialize git in {path || "this folder"}?</div>
        <p className="m-0 text-[12px] text-content-muted">
          Tasks and branches need a git repository before Crew can isolate work.
        </p>
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel="Initialize git"
          onConfirm={() => run("init")}
          onCancel={() => run("dismiss")}
          cancelLabel="Not now"
        />
      </div>
    );
  }

  if (card.kind === "ship-pr") {
    const branch = String(card.payload.branch || "");
    const taskId = typeof card.payload.taskId === "string" ? card.payload.taskId : null;
    return (
      <div className="tm-card my-2">
        <div className="flex items-center justify-between gap-2">
          <span className="tm-card__title">Open a pull request?</span>
          <span className="tm-chip">Review before push</span>
        </div>
        <p className="m-0 text-[12px] text-content-muted">
          Pushes {branch ? `branch ${branch}` : "the finished task branch"} to its own upstream and opens a PR. Nothing is merged automatically.
        </p>
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel="Yes now"
          onConfirm={() => run("ship")}
          onCancel={() => run("dismiss")}
          cancelLabel="Not now"
          extraAction={
            taskId && onOpenTask ? (
              <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => onOpenTask(taskId)}>
                Inspect task
              </button>
            ) : null
          }
        />
      </div>
    );
  }

  if (card.kind === "merge-pr") {
    const prNumber = card.payload.prNumber;
    const headSha = String(card.payload.headSha || "").slice(0, 8);
    const proofEnabled = state.settings.mergeProofEnabled;
    return (
      <div className="tm-card my-2">
        <div className="flex items-center justify-between gap-2">
          <span className="tm-card__title">Merge PR {prNumber ? `#${prNumber}` : ""}?</span>
          <span className="tm-chip tm-chip--waiting">
            {proofEnabled ? "Proof check" : "Ready to merge"}
          </span>
        </div>
        <p className="m-0 text-[12px] text-content-muted">
          Locked to commit <code>{headSha || "latest"}</code>.{" "}
          {proofEnabled
            ? "Merge proof verifies CI, branch freshness and diff safety before merging."
            : "Verifies the head commit and conflict state before merging."}
        </p>
        <ChoiceFooter
          error={error}
          busy={busy}
          confirmLabel="Yes, merge"
          onConfirm={() => {
            if (proofEnabled && onOpenMergeProof) onOpenMergeProof(card);
            else run("merge");
          }}
          onCancel={() => run("dismiss")}
          cancelLabel="Not now"
        />
      </div>
    );
  }

  return (
    <div className="tm-card my-2 flex items-center justify-between gap-2 px-3 py-2 text-[12px] text-content-muted">
      <span>{card.kind}</span>
      <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => run("dismiss")}>
        Dismiss
      </button>
    </div>
  );
}

function resolvedFallbackLabel(card: TeammateCard): string {
  switch (card.kind) {
    case "ship-pr":
      return "Pull request decision recorded";
    case "merge-pr":
      return "Merge decision recorded";
    case "mate-suggestions":
      return "Teammate suggestions handled";
    case "mate-proposal":
      return "Teammate proposal handled";
    case "git-init":
      return "Git initialization handled";
    case "delegation-start":
      return "Delegation start handled";
    default:
      return "Card resolved";
  }
}

function ChoiceFooter({
  error,
  busy,
  confirmLabel,
  confirmDisabled = false,
  cancelLabel = "Not now",
  onConfirm,
  onCancel,
  extraAction,
}: {
  readonly error: string | null;
  readonly busy: boolean;
  readonly confirmLabel: string;
  readonly confirmDisabled?: boolean;
  readonly cancelLabel?: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly extraAction?: React.ReactNode;
}) {
  return (
    <div className="pt-1">
      {error ? (
        <div className="tm-banner mb-2" role="alert">
          {error}
        </div>
      ) : null}
      <div className="tm-card__actions justify-end">
        {extraAction}
        <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          disabled={confirmDisabled || busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
