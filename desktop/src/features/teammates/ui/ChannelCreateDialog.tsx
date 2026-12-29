import {CrewHoldButton} from "./CrewHoldButton";
import { useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Mascot } from "../kit/Mascot";
import { useTeammatesState } from "../model/teammatesStore";
import {
  archiveCrewChannel,
  saveCrewChannel,
  type CrewChannelRecord,
} from "../model/crewChannels";

export function ChannelCreateDialog({
  initial,
  onSaved,
  onClose,
}: {
  readonly initial?: CrewChannelRecord | undefined;
  readonly onSaved?: ((channel: CrewChannelRecord) => void) | undefined;
  readonly onClose: () => void;
}) {
  const state = useTeammatesState();
  const [name, setName] = useState(initial?.name ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(
    initial?.memberIds ?? [],
  );
  const [folders, setFolders] = useState(initial?.projectCwds.join("\n") ?? "");
  const [memoryMd, setMemoryMd] = useState(initial?.memoryMd ?? "");
  const [busy, setBusy] = useState(false);

  const toggleMember = (id: string) => {
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const saved = await saveCrewChannel({
        ...(initial
          ? {
              channelId: initial.channelId,
              icon: initial.icon,

              createdAt: initial.createdAt,
            }
          : {}),
        projectCwds: [
          ...new Set(
            folders
              .split(/\r?\n/)
              .map((v) => v.trim())
              .filter(Boolean),
          ),
        ],
        name: name.trim(),
        memberIds,
        memoryMd,
      });
      onSaved?.(saved);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      title={initial ? `Edit #${initial.name}` : "New Crew Channel"}
      description="Create a focused room for a specific squad, release, or incident."
      size="sm"
      className="tm tm-dialog"
    >
      <div className="tm tm-dialog__scroll">
        <div className="tm-form-field">
          <label htmlFor="ch-name" className="tm-field-label">
            Channel name
          </label>
          <input
            id="ch-name"
            className="tm-text-input"
            placeholder="e.g. release, frontend, incidents"
            autoFocus
            value={name}
            disabled={initial?.channelId === "crew"}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="tm-form-field">
          <span className="tm-field-label">
            Members (leave empty for whole Crew)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {state.profiles.map((p) => {
              const selected = memberIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected}
                  className={`tm-chip cursor-pointer ${
                    selected
                      ? "border-[var(--tm-accent)] bg-[var(--tm-accent-soft)] text-content"
                      : ""
                  }`}
                  onClick={() => toggleMember(p.id)}
                >
                  <Mascot
                    shape={p.mascot.shape}
                    color={p.mascot.color}
                    size={14}
                    still
                    main={p.kind === "main"}
                  />
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="tm-form-field">
          <label className="tm-field-label" htmlFor="ch-projects">
            Project folders · one full path per line
          </label>
          <textarea
            className="tm-textarea"
            id="ch-projects"
            rows={2}
            value={folders}
            placeholder="Empty allows any project in the teammate’s scope"
            onChange={(e) => setFolders(e.target.value)}
          />
          <label htmlFor="ch-memory" className="tm-field-label">
            Channel memory & ground rules
          </label>
          <textarea
            id="ch-memory"
            className="tm-textarea font-mono text-[12px]"
            rows={3}
            placeholder="- Shared decisions and conventions for this channel…"
            value={memoryMd}
            onChange={(e) => setMemoryMd(e.target.value)}
          />
        </div>
      </div>

      <div className="tm tm-dialog__footer">
        {initial && initial.channelId !== "crew" ? (
          <CrewHoldButton
            label="Archive channel"
            className="tm-btn tm-btn--danger"
            disabled={busy}
            onConfirm={() => {
              setBusy(true);
              void archiveCrewChannel(initial.channelId, true).finally(() => {
                setBusy(false);
                onClose();
              });
            }}
          />
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <button type="button" className="tm-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--primary"
            disabled={!name.trim() || busy}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : initial ? "Save channel" : "Create channel"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
