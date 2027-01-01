import { useEffect, useRef, useState } from "react";
import { toDataURL } from "qrcode";
import { Modal } from "../../shared/ui/Modal";
import { SecondaryButton } from "../../shared/ui/SecondaryButton";
import {
  mobileCancelInvite,
  mobileInvite,
  type MobileInvite,
} from "../../platform/tauri/mobile";
import { remaining } from "./access";
import { useNow } from "./useMobileStatus";

export function PairDialog({
  answered,
  onClose,
}: {
  answered: boolean;
  onClose: () => void;
}) {
  const [invite, setInvite] = useState<MobileInvite | null>(null);
  const [picture, setPicture] = useState("");
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const started = useRef(false);
  const now = useNow(true);

  async function create() {
    setShown(false);
    setCopied(false);
    setError("");
    try {
      const next = await mobileInvite();
      setPicture(
        await toDataURL(next.payload, {
          errorCorrectionLevel: "M",
          margin: 2,
          width: 232,
        }),
      );
      setInvite(next);
    } catch (cause) {
      setInvite(null);
      setError(String(cause));
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void create();
  }, []);

  useEffect(() => {
    if (answered) onClose();
  }, [answered, onClose]);

  function close() {
    void mobileCancelInvite().catch(() => {});
    onClose();
  }

  async function copy() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.origin);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const expired = !!invite && invite.expiresAt <= now;
  return (
    <Modal
      title="Pair a phone"
      description="Open VibeGrid on the phone and scan this code. You confirm the phone here before it sees anything."
      onClose={close}
    >
      <div className="flex flex-col items-center gap-4 p-4">
        {error ? (
          <p role="alert" className="text-ui text-danger-fg">
            {error}
          </p>
        ) : null}
        <div className="grid size-[232px] place-items-center overflow-hidden rounded-lg bg-white">
          {expired ? (
            <p className="px-6 text-center text-ui text-black">
              This code expired.
            </p>
          ) : picture && invite ? (
            <img
              src={picture}
              alt="Pairing code. Scan it with the VibeGrid app."
              width={232}
              height={232}
            />
          ) : (
            <span className="text-ui text-black">Making a code</span>
          )}
        </div>
        {invite && !expired ? (
          <>
            <p className="text-ui text-content-muted" aria-live="off">
              Expires in{" "}
              <span className="tabular-nums text-content">
                {remaining(invite.expiresAt, now)}
              </span>
            </p>
            <dl className="w-full space-y-2 text-ui">
              <div className="flex items-center gap-2">
                <dt className="w-16 shrink-0 text-content-muted">Address</dt>
                <dd className="min-w-0 flex-1 truncate font-mono text-content">
                  {invite.origin}
                </dd>
                <SecondaryButton onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy"}
                </SecondaryButton>
              </div>
              <div className="flex items-center gap-2">
                <dt className="w-16 shrink-0 text-content-muted">Code</dt>
                <dd className="min-w-0 flex-1 font-mono text-content">
                  {shown ? invite.code : "Hidden"}
                </dd>
                <SecondaryButton onClick={() => setShown((open) => !open)}>
                  {shown ? "Hide" : "Show"}
                </SecondaryButton>
              </div>
            </dl>
          </>
        ) : null}
        <div className="flex w-full justify-end gap-2">
          <SecondaryButton onClick={() => void create()}>
            Make a new code
          </SecondaryButton>
          <SecondaryButton onClick={close}>Cancel</SecondaryButton>
        </div>
      </div>
    </Modal>
  );
}
