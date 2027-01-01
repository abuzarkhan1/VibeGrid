import { useState } from "react";
import { Modal } from "../../shared/ui/Modal";
import { SecondaryButton } from "../../shared/ui/SecondaryButton";
import {
  mobileAnswerPairing,
  mobileConfirm,
  type MobileGrants,
  type MobileStatus,
} from "../../platform/tauri/mobile";
import { AccessPicker } from "./AccessPicker";
import { remaining } from "./access";
import { localProjects } from "./projects";
import { useMobileStatus, useNow } from "./useMobileStatus";

function PhoneRequest({
  pending,
}: {
  pending: NonNullable<MobileStatus["pending"]>;
}) {
  const [grants, setGrants] = useState<MobileGrants>({});
  const [matches, setMatches] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = useNow(true);

  async function answer(value: MobileGrants | null) {
    setBusy(true);
    try {
      await mobileAnswerPairing(pending.id, value);
    } catch (cause) {
      setError(String(cause));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Pair “${pending.label}”?`}
      description="Only continue if you started this from your own phone."
      onClose={() => void answer(null)}
      fitViewport
    >
      <div className="space-y-4 p-4">
        <div>
          <p className="text-ui text-content-muted">
            Both screens must show these words:
          </p>
          <p className="mt-1 text-xl font-semibold text-content">
            {pending.words.join(" ")}
          </p>
          <label className="mt-2 flex items-center gap-2 text-ui text-content">
            <input
              type="checkbox"
              checked={matches}
              onChange={(event) => setMatches(event.target.checked)}
            />
            The phone shows the same words
          </label>
        </div>
        <div>
          <h3 className="mb-2 text-ui font-medium text-content">
            Projects this phone can use
          </h3>
          <AccessPicker
            projects={localProjects()}
            grants={grants}
            onChange={setGrants}
          />
        </div>
        {error ? (
          <p role="alert" className="text-ui text-danger-fg">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-ui-sm text-content-muted">
            Rejected automatically in {remaining(pending.expiresAt, now)}
          </span>
          <SecondaryButton disabled={busy} onClick={() => void answer(null)}>
            Reject
          </SecondaryButton>
          <SecondaryButton
            disabled={busy || !matches || Object.keys(grants).length === 0}
            onClick={() => void answer(grants)}
          >
            Pair this phone
          </SecondaryButton>
        </div>
      </div>
    </Modal>
  );
}

function ActionRequest({
  request,
}: {
  request: MobileStatus["confirmations"][number];
}) {
  const now = useNow(true);
  const deleting = request.operation === "deleteSession";
  const answer = (allowed: boolean) =>
    void mobileConfirm(request.id, allowed).catch(() => {});
  return (
    <Modal
      title={deleting ? "Delete this session?" : "Undo this session's changes?"}
      description={
        deleting
          ? `${request.device} asked to delete “${request.title}”. This can't be undone.`
          : `${request.device} asked to put files back to how they were before “${request.title}” changed them.`
      }
      onClose={() => answer(false)}
      size="sm"
    >
      <div className="flex items-center justify-end gap-2 p-4">
        <span className="mr-auto text-ui-sm text-content-muted">
          Expires in {remaining(request.expiresAt, now)}
        </span>
        <SecondaryButton onClick={() => answer(false)}>
          Keep as is
        </SecondaryButton>
        <SecondaryButton danger onClick={() => answer(true)}>
          {deleting ? "Delete session" : "Undo changes"}
        </SecondaryButton>
      </div>
    </Modal>
  );
}

export function PhoneRequests() {
  const { status } = useMobileStatus();
  if (!status?.enabled) return null;
  if (status.pending)
    return <PhoneRequest key={status.pending.id} pending={status.pending} />;
  const [request] = status.confirmations;
  return request ? <ActionRequest key={request.id} request={request} /> : null;
}
