import { useRef, type MouseEvent } from "react";
import {
  downloadPercent,
  updateNeedsRecheck,
  updateView,
  type UpdateView,
} from "../model/updateProgress";
import {
  installPendingUpdate,
  resumeUpdate,
  runUpdateFlow,
  showUpdateDialog,
  snoozeUpdate,
  useUpdater,
  type UpdaterSnapshot,
} from "../model/updater";
import type { InstalledUpdate } from "../model/updateNotice";
import { RevealHeight } from "../../shared/ui/RevealHeight";
import { ChevronDown, X } from "../../shared/ui/icons";
import { UpdateGlyph } from "./UpdateGlyph";

function useHeldView(view: UpdateView | null) {
  const held = useRef(view);
  if (view) held.current = view;
  return view ?? held.current;
}

export function UpdateProgressValue({
  snapshot,
}: {
  snapshot: UpdaterSnapshot;
}) {
  if (snapshot.phase !== "downloading") return null;
  return (
    <span
      role="progressbar"
      aria-label="Update download"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={downloadPercent(snapshot)}
      className="sr-only"
    />
  );
}

type CardAction = { label: string; run: () => void };

type CardProps = {
  view: UpdateView;
  snapshot: UpdaterSnapshot;
  onOpen: () => void;
  primary?: CardAction;
  secondary?: CardAction;
  onDismiss?: () => void;
  dismissLabel?: string;
};

export function UpdateCard({
  view,
  snapshot,
  onOpen,
  primary,
  secondary,
  onDismiss,
  dismissLabel,
}: CardProps) {
  const header = useRef<HTMLButtonElement>(null);
  const { kind, title, status, quiet, percent, fraction } = view;
  const heldActions = useRef({ primary, secondary });
  const actionsOpen = !!primary && !quiet;
  if (actionsOpen) heldActions.current = { primary, secondary };
  const actions = heldActions.current;

  const act = (run: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.currentTarget === document.activeElement)
      header.current?.focus({ preventScroll: true });
    run();
  };

  return (
    <section
      aria-label="Software update"
      className="update-card"
      data-update-kind={kind}
      data-quiet={quiet || undefined}
    >
      <button
        ref={header}
        type="button"
        onClick={onOpen}
        aria-expanded={quiet ? false : undefined}
        className="update-card-header"
      >
        <UpdateGlyph kind={kind} fraction={fraction} quiet={quiet} />
        <span className="update-card-copy">
          <span key={title} className="update-card-title update-swap">
            {title.startsWith("VibeGrid ") ? (
              <>
                <span className="update-card-name">VibeGrid </span>
                {title.slice("VibeGrid ".length)}
              </>
            ) : (
              title
            )}
          </span>
          <RevealHeight open={!quiet}>
            <span>
              <span key={kind} className="update-card-status update-swap">
                {status}
              </span>
            </span>
          </RevealHeight>
        </span>
        {percent != null ? (
          <span className="update-card-percent update-swap">{percent}%</span>
        ) : null}
        {quiet ? (
          <ChevronDown
            className="update-card-chevron update-swap"
            strokeWidth={1.75}
            aria-hidden
          />
        ) : null}
      </button>
      <UpdateProgressValue snapshot={snapshot} />
      {onDismiss && !quiet ? (
        <button
          type="button"
          aria-label={dismissLabel}
          title={dismissLabel}
          onClick={act(onDismiss)}
          className="update-card-dismiss update-swap"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}
      <RevealHeight open={actionsOpen}>
        <div>
          <div className="update-card-actions">
            {actions.primary ? (
              <button
                type="button"
                className="update-button"
                data-tone="primary"
                onClick={act(actions.primary.run)}
              >
                {actions.primary.label}
              </button>
            ) : null}
            {actions.secondary ? (
              <button
                type="button"
                className="update-button"
                onClick={act(actions.secondary.run)}
              >
                {actions.secondary.label}
              </button>
            ) : null}
          </div>
        </div>
      </RevealHeight>
    </section>
  );
}

function updateCardActions(
  view: UpdateView,
  snapshot: UpdaterSnapshot,
): Pick<CardProps, "primary" | "secondary"> {
  const install = () => void installPendingUpdate();
  const details = {
    label: snapshot.notes ? "What’s new" : "Details",
    run: showUpdateDialog,
  };
  switch (view.kind) {
    case "available":
      return { primary: { label: "Update", run: install }, secondary: details };
    case "ready":
      return {
        primary: { label: "Restart", run: install },
        secondary: snapshot.notes ? details : undefined,
      };
    case "failed":
      return {
        primary: updateNeedsRecheck(snapshot)
          ? { label: "Check again", run: () => void runUpdateFlow(false) }
          : {
              label: snapshot.restartRequired ? "Restart" : "Try again",
              run: install,
            },
        secondary: { label: "Details", run: showUpdateDialog },
      };
    default:
      return {};
  }
}

export function SidebarUpdateFooter({
  update,
  onOpenWhatsNew,
  onDismissUpdate,
}: {
  update?: InstalledUpdate | null;
  onOpenWhatsNew?: (version: string) => void;
  onDismissUpdate?: () => void;
}) {
  const { snapshot, snoozed } = useUpdater();
  const current = updateView(
    snapshot,
    snoozed,
    onOpenWhatsNew && onDismissUpdate ? update?.version : undefined,
  );
  const view = useHeldView(current);
  const installed = view?.kind === "installed";
  const snoozable = view?.kind === "available" || view?.kind === "ready";

  return (
    <RevealHeight open={!!current} data-update-footer="">
      <div>
        {view ? (
          <div className="update-footer">
            <UpdateCard
              view={view}
              snapshot={snapshot}
              onOpen={() => {
                if (installed) {
                  onOpenWhatsNew?.(view.version);
                  onDismissUpdate?.();
                } else if (view.quiet) resumeUpdate();
                else showUpdateDialog();
              }}
              onDismiss={
                installed
                  ? onDismissUpdate
                  : snoozable
                    ? snoozeUpdate
                    : undefined
              }
              dismissLabel={installed ? "Dismiss update notification" : "Later"}
              {...updateCardActions(view, snapshot)}
            />
          </div>
        ) : null}
      </div>
    </RevealHeight>
  );
}

const RAIL_STATUS = {
  available: "Update available",
  downloading: "Downloading",
  installing: "Installing",
  restarting: "Restarting",
  ready: "Ready to restart",
  failed: "Needs attention",
  installed: "What’s new",
} as const;

export function UpdateRailButton({
  update,
  onOpenWhatsNew,
  onDismissUpdate,
}: {
  update?: InstalledUpdate | null;
  onOpenWhatsNew?: (version: string) => void;
  onDismissUpdate?: () => void;
}) {
  const { snapshot, snoozed } = useUpdater();
  const current = updateView(
    snapshot,
    snoozed,
    onOpenWhatsNew ? update?.version : undefined,
  );
  const view = useHeldView(current);

  return (
    <RevealHeight open={!!current} data-update-rail="">
      <div>
        {view ? (
          <div className="update-rail">
            <button
              type="button"
              data-rail-tip={view.title}
              data-rail-tip-detail={RAIL_STATUS[view.kind]}
              aria-label={`${view.title}, ${RAIL_STATUS[view.kind]}`}
              onClick={() => {
                if (view.kind === "installed") {
                  onOpenWhatsNew?.(view.version);
                  onDismissUpdate?.();
                } else showUpdateDialog();
              }}
              className="update-rail-button"
            >
              <UpdateGlyph
                kind={view.kind}
                fraction={view.fraction}
                quiet={view.quiet}
              />
            </button>
            <UpdateProgressValue snapshot={snapshot} />
          </div>
        ) : null}
      </div>
    </RevealHeight>
  );
}
