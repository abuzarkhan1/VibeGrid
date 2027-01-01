import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Pencil } from "../../../shared/ui/icons";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { formatExactTokens, formatTokenCount } from "../../usage/model/usageAnalytics";
import { costSeries } from "../../usage/model/usageCost";
import { formatDay } from "../../usage/model/usageTimeline";
import { UsageDailyChart, type ChartUnit } from "../../usage/ui/UsageDailyChart";
import { UsagePeakHours } from "../../usage/ui/UsagePeakHours";
import { UsageModelShare } from "../../usage/ui/UsageModelShare";
import { summarizeActivity } from "../model/activity";
import {
  PROFILE_NAME_LIMIT,
  saveProfileName,
  useProfile,
  type NameSource,
  type Profile,
} from "../model/profile";
import { useProfileActivity } from "../model/useProfileActivity";
import { ActivityYear } from "./ActivityYear";
import { ProfileAvatar } from "./ProfileAvatar";

const SOURCE_HINT: Record<NameSource, string> = {
  custom: "The name you chose",
  git: "From your Git name",
  account: "From your computer account",
  username: "From your computer username",
  none: "Add your name",
};

const plural = (count: number, word: string) =>
  `${word}${count === 1 ? "" : "s"}`;

export function ProfilePage() {
  const profile = useProfile();
  const { days, hours, models, recentModels, windows, loading, error, reload } =
    useProfileActivity();
  const [unit, setUnit] = useState<ChartUnit>("tokens");
  const { year, recent } = windows;
  const summary = useMemo(
    () => summarizeActivity(days, year.toDate),
    [days, year.toDate],
  );
  const recentDays = useMemo(
    () =>
      days.filter((row) => row.key >= recent.fromDate && row.key <= recent.toDate),
    [days, recent],
  );
  const costPoints = useMemo(() => costSeries(recentModels), [recentModels]);
  const failed = error != null && days.length === 0;
  const pending = failed || (loading && days.length === 0);

  return (
    <div data-app-usage data-profile-page className="flex flex-col gap-4 pt-1">
      <section
        aria-label="Profile"
        className="usage-card usage-hero relative isolate overflow-hidden rounded-2xl border border-content/10 bg-content/3"
      >
        {profile.photo ? (
          <img
            src={profile.photo}
            alt=""
            aria-hidden
            draggable={false}
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
            className="profile-wash pointer-events-none absolute inset-x-0 top-0 -z-10 h-40 w-full object-cover"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-5 pb-5 pt-5">
          <ProfileAvatar profile={profile} size={48} />
          <div className="min-w-52 flex-1">
            <ProfileName profile={profile} />
            <p className="text-[12px] text-content-muted">
              {summary.since
                ? `Building with VibeGrid since ${formatDay(summary.since, true)}`
                : pending
                  ? "\u00a0"
                  : "Your first turn starts your history"}
            </p>
          </div>
        </div>
        {failed ? null : (
          <>
            <div className="px-5 pb-4">
              <ActivityYear
                days={days}
                fromDate={year.fromDate}
                toDate={year.toDate}
                loading={loading}
              />
            </div>
            <dl className="grid grid-cols-3 border-t border-content/10 @min-[700px]/settings:grid-cols-5">
              <Stat label="Current streak" value={formatExactTokens(summary.currentStreak)} unit={plural(summary.currentStreak, "day")} pending={pending} />
              <Stat label="Longest streak" value={formatExactTokens(summary.longestStreak)} unit={plural(summary.longestStreak, "day")} pending={pending} />
              <Stat label="Active days" value={formatExactTokens(summary.activeDays)} pending={pending} />
              <Stat label="Turns" value={formatExactTokens(summary.turns)} pending={pending} />
              <Stat label="All-time tokens" value={summary.tokensKnown ? formatTokenCount(summary.totalTokens) : "—"} pending={pending} />
            </dl>
          </>
        )}
      </section>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-content/10 bg-content/3 px-5 py-4 text-[12px] text-content-muted"
        >
          <span>Couldn’t load your activity. {error}</span>
          <SecondaryButton onClick={() => void reload()}>Try again</SecondaryButton>
        </div>
      ) : null}

      {failed ? null : (
        <>
          <UsageDailyChart
            headline="in the last 30 days"
            seriesRows={recentDays}
            costPoints={costPoints}
            unit={unit}
            onUnitChange={setUnit}
            fromDate={recent.fromDate}
            toDate={recent.toDate}
            loading={loading}
          />
          <div className="grid gap-4 @min-[820px]/settings:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <UsageModelShare
              rows={models}
              loading={pending}
              description="By tokens, all time"
              elsewhere="in Usage & Analytics"
            />
            <UsagePeakHours cells={hours} loading={loading} />
          </div>
        </>
      )}
      <p className="text-[11px] text-content-muted">
        Measured from turns saved on this computer. Your name and photo stay here too.
      </p>
    </div>
  );
}

function ProfileName({ profile }: { profile: Profile }) {
  const [draft, setDraft] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const finish = (save: boolean, refocus = false) => {
    if (draft == null) return;
    if (save) saveProfileName(draft);
    setDraft(null);
    if (refocus) requestAnimationFrame(() => trigger.current?.focus());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === "Enter", true);
  };

  if (draft != null) {
    return (
      <>
        <h1 className="sr-only">{profile.name}</h1>
        <input
          autoFocus
          aria-label="Your name"
          value={draft}
          maxLength={PROFILE_NAME_LIMIT}
          placeholder="Your name"
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => finish(true)}
          className="-mx-2 w-full max-w-96 rounded-lg bg-content/6 px-2 text-[18px] font-semibold leading-7 tracking-[-0.015em] text-content outline-none ring-1 ring-content/20 placeholder:text-content-muted focus:ring-2 focus:ring-usage-accent/60"
        />
      </>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <h1
        title={profile.ready ? SOURCE_HINT[profile.source] : undefined}
        className="min-w-0 truncate text-[18px] font-semibold leading-7 tracking-[-0.015em] text-content"
      >
        {profile.ready ? profile.name : "\u00a0"}
      </h1>
      <button
        ref={trigger}
        type="button"
        aria-label="Edit name"
        title="Edit name"
        onClick={() => setDraft(profile.source === "none" ? "" : profile.name)}
        className="grid size-7 shrink-0 place-items-center rounded-lg text-content-muted hover:bg-content/8 hover:text-content focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Pencil className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}

function Stat({
  label,
  value,
  unit,
  pending,
}: {
  label: string;
  value: string;
  unit?: string;
  pending: boolean;
}) {
  return (
    <div data-profile-stat={label} className="flex min-w-0 flex-col-reverse justify-end px-5 py-3">
      <dt className="text-[11px] text-content-muted">{label}</dt>
      <dd className="flex items-baseline gap-1.5">
        <span className="text-[16px] font-semibold leading-6 tracking-[-0.01em] tabular-nums text-content">
          {pending ? "—" : value}
        </span>
        {unit ? <span className="text-[11px] text-content-muted">{unit}</span> : null}
      </dd>
    </div>
  );
}
