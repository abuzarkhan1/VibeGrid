import { NativePopupHost } from "./NativePopupHost";
import { X } from "./icons";
import { useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { useDialogFocusScope } from "../hooks/useDialogFocusScope";
import { LAYER } from "../lib/layers";
import { SurfaceBackdrop } from "../../app/shell/SurfaceBackdrop";
import { InDialog } from "./Popover";

export type ModalSize = "sm" | "md" | "lg";

const WIDTH: Record<ModalSize, string> = {
  sm: "w-[min(420px,calc(100vw-24px))]",
  md: "w-[min(512px,calc(100vw-24px))]",
  lg: "w-[min(880px,calc(100vw-24px))]",
};

const TOP: Record<ModalSize, string> = {
  sm: "top-[22%]",
  md: "top-[10%]",
  lg: "top-[8%]",
};

type Props = {
  onClose: () => void;
  title: string;
  description?: string;
  size?: ModalSize;
  /** Keeps the accessible title while letting focused content own the visual hierarchy. */
  minimalHeader?: boolean;
  /** Drops the close button; Escape and clicking outside still close. */
  hideClose?: boolean;
  /** Extra classes on the panel (fixed height, etc). */
  className?: string;
  /** Keep taller dialogs inside the viewport, scrolling their content. */
  fitViewport?: boolean;
  children: ReactNode;
};

export function ModalPanel({
  onClose,
  title,
  description,
  size = "md",
  minimalHeader = false,
  hideClose = false,
  className,
  fitViewport = false,
  children,
}: Props) {
  const popupHost = useContext(NativePopupHost);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useDialogFocusScope<HTMLDivElement>({
    initialFocus: minimalHeader || hideClose ? undefined : closeRef,
    trap: true,
    inert: true,
  });
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const uid = useId();
  const titleId = `${uid}-title`;
  const descriptionId = description ? `${uid}-desc` : undefined;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest("[data-dialog-popover]")) ||
        // A popover open from its controls takes Escape first.
        document.querySelector("[data-dialog-popover]")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className={
        popupHost
          ? "relative z-[1] w-full"
          : `absolute z-[1] left-1/2 ${fitViewport ? "top-1/2 -translate-y-1/2" : TOP[size]} ${WIDTH[size]} -translate-x-1/2`
      }
    >
      <div
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onMouseDown={(event) => event.stopPropagation()}
        className={`relative isolate flex flex-col overflow-hidden rounded-3xl border border-border shadow-float ${fitViewport ? "max-h-[calc(100dvh-32px)]" : ""} ${className ?? ""}`}
      >
        <SurfaceBackdrop className="modal-surface bg-background-base" />
        <div className="modal-panel relative z-[1] flex min-h-0 flex-1 flex-col">
          <header
            className={
              minimalHeader
                ? "absolute top-3 right-3 z-[2]"
                : "flex shrink-0 items-start gap-2 px-4 pt-3"
            }
          >
            <div
              className={minimalHeader ? "sr-only" : "min-w-0 flex-1 pt-0.5"}
            >
              <h2
                id={titleId}
                className="text-lg font-semibold leading-tight tracking-tight text-content"
              >
                {title}
              </h2>
              {description ? (
                <p
                  id={descriptionId}
                  className="mt-0.5 truncate text-ui-sm leading-snug text-content-muted"
                >
                  {description}
                </p>
              ) : null}
            </div>
            {hideClose ? null : (
              <button
                ref={closeRef}
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="grid size-7 shrink-0 place-items-center rounded-md text-content/45 hover:bg-content/6 hover:text-content"
              >
                <X className="size-3.5" strokeWidth={1.75} />
              </button>
            )}
          </header>
          <div
            ref={lockOverscroll}
            className="min-h-0 flex-1 overflow-y-auto overscroll-none"
          >
            <InDialog.Provider value>{children}</InDialog.Provider>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Modal(props: Props) {
  const host = useContext(NativePopupHost);
  if (host) return createPortal(<ModalPanel {...props} />, host);
  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="modal-backdrop dialog-scrim absolute inset-0 z-0 bg-black/40"
        onMouseDown={props.onClose}
      />
      <ModalPanel {...props} />
    </div>,
    document.body,
  );
}
