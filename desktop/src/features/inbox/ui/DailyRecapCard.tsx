import type { DailyRecap, RecapPart } from "../model/dailyRecap";
import { useDailyRecap } from "../model/useDailyRecap";

function partClass(part: RecapPart): string | undefined {
  if (!part.strong) return undefined;
  if (part.tone === "good") return "font-medium text-state-done";
  if (part.tone === "bad") return "font-medium text-state-danger";
  return "font-medium text-content/85";
}

function tileDetailClass(tone: "good" | "bad" | undefined): string {
  if (tone === "good") return "text-[11px] text-state-done/90";
  if (tone === "bad") return "text-[11px] text-state-danger/90";
  return "text-[11px] text-content/45";
}

/** The day's digest and tiles; nothing at all when the ledger has no story to tell. */
export function DailyRecapCard({ recap }: { recap: DailyRecap | null }) {
  if (!recap || (recap.sentences.length === 0 && recap.tiles.length === 0)) {
    return null;
  }
  return (
    <section
      aria-label="Today's recap"
      data-daily-recap
      className="mx-1.5 mt-1.5 flex flex-col gap-2 rounded-lg border border-stroke bg-content/[0.02] px-3.5 py-3"
    >
      {recap.sentences.length > 0 ? (
        <div className="flex flex-col gap-1 text-[12px] leading-[1.55] text-content/60">
          {recap.sentences.map((sentence) => (
            <p key={sentence.id}>
              {sentence.parts.map((part, index) => (
                <span key={index} className={partClass(part)}>
                  {part.text}
                </span>
              ))}
            </p>
          ))}
        </div>
      ) : null}
      {recap.tiles.length > 0 ? (
        <dl className="flex flex-wrap gap-1.5">
          {recap.tiles.map((tile) => (
            <div
              key={tile.id}
              data-recap-tile={tile.id}
              className="flex min-w-[128px] flex-1 flex-col gap-0.5 rounded-md border border-stroke/60 px-2.5 py-1.5"
            >
              <dt className="truncate text-[10px] text-content-muted">
                {tile.lead}
              </dt>
              <dd className="truncate text-[13px] leading-4 text-content/90">
                {tile.value}
              </dd>
              {tile.detail ? (
                <dd className={`truncate ${tileDetailClass(tile.detailTone)}`}>
                  {tile.detail}
                </dd>
              ) : null}
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** Reads the ledger and renders the card; hides itself while empty or loading. */
export function DailyRecapPanel({ refreshToken }: { refreshToken: number }) {
  const { recap } = useDailyRecap(refreshToken);
  return <DailyRecapCard recap={recap} />;
}
