import "../styles/teammates.css";
import { Clock } from "../../../shared/ui/icons";
import { useCrewText } from "../model/crewI18n";
import type { ChannelWaitItem } from "../model/crewChannels";

const MAX_VISIBLE_WAIT_ITEMS = 3;

export function ChannelWaitBanner({
  items,
  onOpenTeammate,
  onOpenHolder,
  onNotifyHolder,
  onOpenWaiter,
}: {
  readonly items: readonly ChannelWaitItem[];
  readonly onOpenTeammate?: ((teammateId: string) => void) | undefined;
  readonly onOpenHolder?: ((teammateId: string) => void) | undefined;
  readonly onNotifyHolder?: ((item: ChannelWaitItem) => void) | undefined;
  readonly onOpenWaiter?: ((teammateId: string) => void) | undefined;
}) {
  const { t } = useCrewText();
  if (items.length === 0) return null;

  const openHolder = onOpenHolder ?? onOpenTeammate;
  const openWaiter = onOpenWaiter ?? onOpenTeammate;
  const visible = items.slice(0, MAX_VISIBLE_WAIT_ITEMS);
  const overflowCount = Math.max(0, items.length - MAX_VISIBLE_WAIT_ITEMS);

  return (
    <div
      className="mx-4 mt-2 flex flex-col gap-1 rounded-xl border border-[var(--tm-border)] bg-content/[0.04] px-3 py-2 text-[11.5px]"
      role="status"
      aria-live="polite"
      aria-label={t("crew.wait.bannerAria")}
      data-channel-wait-banner
    >
      {visible.map((item, idx) => (
        <div
          key={`${item.teammateId}-${item.reason}-${idx}`}
          className="flex flex-wrap items-center justify-between gap-2"
          data-wait-item-reason={item.reason}
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-content-muted">
            <Clock className="size-3 shrink-0 text-[#f59e0b]" />
            <span className="truncate">{item.detail}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {item.holderTeammateId && openHolder ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost shrink-0"
                onClick={() => openHolder(item.holderTeammateId!)}
              >
                {t("crew.wait.openHolder")}
              </button>
            ) : null}
            {item.holderTeammateId && onNotifyHolder ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost shrink-0"
                onClick={() => onNotifyHolder(item)}
              >
                {t("crew.wait.notifyHolder")}
              </button>
            ) : null}
            {openWaiter ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost shrink-0"
                onClick={() => openWaiter(item.teammateId)}
              >
                {t("crew.wait.openWaiter")}
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {overflowCount > 0 ? (
        <div
          className="pl-4.5 text-[11px] font-medium text-content-muted"
          data-wait-overflow
        >
          {t("crew.wait.more", { count: overflowCount })}
        </div>
      ) : null}
    </div>
  );
}
