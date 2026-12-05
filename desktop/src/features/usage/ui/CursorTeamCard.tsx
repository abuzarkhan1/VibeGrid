import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import {
  connectCursorAdmin,
  cursorAdminStatus,
  disconnectCursorAdmin,
  loadCursorTeamSpend,
  type CursorTeamSpend,
} from "../model/cursorAdmin";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { ChevronDown } from "../../../shared/ui/icons";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";

type Busy = "status" | "connect" | "disconnect" | "load" | null;

const INPUT_CLASS =
  "min-w-48 flex-1 rounded-lg border border-content/15 bg-content/3 px-3 py-2 text-[13px] text-content outline-none transition-colors placeholder:text-content-muted hover:border-content/25 focus:border-content/35 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

/**
 * Body of the "Cursor team" group inside the quota card. Rendered flush —
 * the group divider lives in UsageQuotaSection.
 */
export function CursorTeamCard() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<Busy>("status");
  const [key, setKey] = useState("");
  const [spend, setSpend] = useState<CursorTeamSpend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((value) => !value);

  useEffect(() => {
    let live = true;
    cursorAdminStatus()
      .then((value) => {
        if (live) setConnected(value);
      })
      .catch((reason) => {
        if (!live) return;
        setConnected(false);
        setError(reasonText(reason));
      })
      .finally(() => {
        if (live) setBusy(null);
      });
    return () => {
      live = false;
    };
  }, []);

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (busy !== null || key.trim() === "") return;
    setBusy("connect");
    setError(null);
    try {
      await connectCursorAdmin(key);
      setConnected(true);
      setKey("");
      setSpend(null);
    } catch (reason) {
      setError(reasonText(reason));
    } finally {
      setBusy(null);
    }
  };

  const load = async () => {
    if (busy !== null) return;
    setBusy("load");
    setError(null);
    try {
      const result = await loadCursorTeamSpend();
      setSpend(result);
      if (result.status !== "ok" && result.error) setError(result.error);
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (busy !== null) return;
    setBusy("disconnect");
    setError(null);
    try {
      await disconnectCursorAdmin();
      setConnected(false);
      setSpend(null);
      setKey("");
    } catch (reason) {
      setError(reasonText(reason));
    } finally {
      setBusy(null);
    }
  };

  if (connected === null) {
    return (
      <CursorTeamRow status="Checking…" open={open} onToggle={toggle}>
        <div className="px-4 py-3 text-[12px] text-content-muted">
          Checking the saved Cursor key…
        </div>
      </CursorTeamRow>
    );
  }

  if (connected) {
    return (
      <CursorTeamRow status="Connected · Team Admin API" open={open} onToggle={toggle}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <div className="flex flex-wrap gap-2">
            <SecondaryButton
              disabled={busy !== null}
              onClick={() => void load()}
            >
              {busy === "load" ? "Loading…" : "Load team spend"}
            </SecondaryButton>
            <SecondaryButton
              danger
              disabled={busy !== null}
              onClick={() => void disconnect()}
            >
              {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
            </SecondaryButton>
          </div>
        </div>
        {spend?.status === "ok" && spend.totalSpendUsd != null ? (
          <>
            <div className="flex flex-col divide-y divide-content/5 border-t border-content/5">
              <SpendRow
                label="Current cycle spend"
                value={`$${spend.totalSpendUsd.toFixed(2)}`}
              />
              {spend.memberCount != null ? (
                <SpendRow
                  label="Members"
                  value={`${spend.memberCount} ${
                    spend.memberCount === 1 ? "member" : "members"
                  }`}
                />
              ) : null}
              {spend.cycleStart != null ? (
                <SpendRow
                  label="Cycle started"
                  value={new Date(spend.cycleStart).toLocaleDateString(
                    undefined,
                    { year: "numeric", month: "short", day: "numeric" },
                  )}
                />
              ) : null}
            </div>
            <p className="px-4 pb-2.5 pt-1.5 text-[10px] leading-relaxed text-content-muted">
              Cursor reports current-billing-cycle member spend. This is
              Cursor&apos;s own figure, not a VibeGrid estimate.
            </p>
          </>
        ) : spend?.status !== "ok" && spend?.error ? null : (
          <p className="px-4 pb-2.5 text-[10px] leading-relaxed text-content-muted">
            Load the current billing cycle&apos;s member spend on demand.
            Nothing is polled.
          </p>
        )}
        {error ? (
          <p role="alert" className="px-4 pb-2.5 text-[11px] text-danger-fg">
            {error}
          </p>
        ) : null}
      </CursorTeamRow>
    );
  }

  return (
    <CursorTeamRow
      status="Not connected · Team Admin API"
      open={open}
      onToggle={toggle}
    >
      <div className="flex flex-col gap-2 px-4 py-2.5">
        <form
          onSubmit={(event) => void connect(event)}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="password"
            aria-label="Cursor Team Admin API key"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder="Team Admin API key"
            className={INPUT_CLASS}
          />
          <SecondaryButton
            type="submit"
            disabled={busy !== null || key.trim() === ""}
          >
            {busy === "connect" ? "Connecting…" : "Connect"}
          </SecondaryButton>
        </form>
        <p className="text-[10px] leading-relaxed text-content-muted">
          Optional, using Cursor&apos;s official Team Admin API. A Team Admin
          API key is required; personal plans are unsupported. The key is
          stored in the app&apos;s local data directory and never reaches this
          page.
        </p>
        {error ? (
          <p role="alert" className="text-[11px] text-danger-fg">
            {error}
          </p>
        ) : null}
      </div>
    </CursorTeamRow>
  );
}

function CursorTeamRow({
  status,
  open,
  onToggle,
  children,
}: {
  status: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const controls = useId();
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-content/5 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <HarnessIcon harness="cursor" className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] text-content/80">
            Cursor team
          </span>
          <span className="block truncate text-[11px] text-content-muted">
            {status}
          </span>
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 text-content/40 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={1.75}
        />
      </button>
      {open ? (
        <div id={controls} className="flex flex-col">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function SpendRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2">
      <span className="text-[11px] text-content-muted">{label}</span>
      <span className="tabular-nums text-[12px] text-content/80">{value}</span>
    </div>
  );
}

function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
