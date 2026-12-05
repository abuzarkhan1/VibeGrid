import type { ReactNode } from "react";
import { Modal } from "../../shared/ui/Modal";
import { HeroBand } from "../../shared/ui/HeroBand";
import { X } from "../../shared/ui/icons";

type Props = {
  hero: ReactNode;
  title: string;
  description: string;
  details?: ReactNode;
  dismissLabel?: string;
  confirmLabel?: string;
  onDismiss: () => void;
  onConfirm?: () => void;
  /**
   * "sheet" is the quiet one-time notice (Modal's `sm`: 420px, 64px band).
   * "feature" is the launch presentation (Modal's `md`: 512px, full-bleed
   * illustration, its own close) that a release with new capabilities earns.
   */
  presentation?: "sheet" | "feature";
};

/** One-time announcement sheet, sized and spaced after the reference design:
 * 420px panel, 20px body padding, 64px hero, 32px actions. The "feature"
 * presentation follows the launch variant: the wider 512px panel, full-bleed
 * hero with its own close button, centered pitch, capsule actions. */
export function AnnouncementSheet({
  hero,
  title,
  description,
  details,
  dismissLabel = "Got it",
  confirmLabel,
  onDismiss,
  onConfirm,
  presentation = "sheet",
}: Props) {
  const feature = presentation === "feature";
  return (
    <Modal
      onClose={onDismiss}
      title={title}
      description={description}
      size={feature ? "md" : "sm"}
      minimalHeader
      hideClose={feature}
    >
      <div
        data-announcement-presentation={presentation}
        className={feature ? "relative" : undefined}
      >
        <HeroBand tall={feature}>{hero}</HeroBand>
        {feature ? (
          <button
            type="button"
            aria-label="Close"
            onClick={onDismiss}
            className="absolute end-3 top-3 grid size-6 place-items-center rounded-md bg-content/10 text-content/70 backdrop-blur-sm transition-colors hover:bg-content/20 hover:text-content focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </div>
      <div
        className={
          feature
            ? "flex flex-col items-center px-6 pb-6 pt-5 text-center"
            : "flex flex-col items-center px-5 py-5 text-center"
        }
      >
        <h3 className="text-[15px] font-semibold tracking-tight text-content">
          {title}
        </h3>
        <p
          className={
            feature
              ? "mt-1.5 max-w-[380px] text-[12px] leading-relaxed text-content-muted"
              : "mt-1 text-[12px] leading-relaxed text-content-muted"
          }
        >
          {description}
        </p>
        {details ? (
          <div
            className={
              feature
                ? "mt-4 w-full text-left text-[12px] leading-relaxed text-content/70"
                : "mt-3 w-full text-left text-[12px] leading-relaxed text-content/70"
            }
          >
            {details}
          </div>
        ) : null}
        <div
          className={
            feature
              ? "mt-5 flex w-full justify-center gap-2.5"
              : "mt-4 flex w-full gap-2"
          }
        >
          {confirmLabel && onConfirm ? (
            <button
              type="button"
              onClick={onConfirm}
              className={
                feature
                  ? "h-8 min-w-24 rounded-full bg-content/8 px-4 text-[12px] font-medium text-content hover:bg-content/12"
                  : "h-8 flex-1 rounded-md bg-content/8 px-3 text-[12px] font-medium text-content hover:bg-content/12"
              }
            >
              {confirmLabel}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onDismiss}
            className={
              feature
                ? "h-8 min-w-24 rounded-full bg-accent px-4 text-[12px] font-medium text-accent-foreground hover:brightness-110"
                : "h-8 flex-1 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground hover:brightness-110"
            }
          >
            {dismissLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
