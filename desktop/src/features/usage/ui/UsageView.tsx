import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  ChartBreakoutSquare,
  ChevronDown,
  MoreHorizontal,
  RefreshCw,
} from "../../../shared/ui/icons";
import { PageTab } from "../../../shared/ui/PageTab";
import { Popover } from "../../../shared/ui/Popover";
import { SearchableSelect } from "../../../shared/ui/SearchableSelect";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Segmented } from "../../../shared/ui/Segmented";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { saveTextFile } from "../../../platform/tauri/fs";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { useProviderAccountUsage } from "../../providers/model/accountUsage";
import { subscribeProviderAccounts } from "../../providers/model/providerAccounts";
import {
  loadRateLimits,
  useCachedRateLimits,
} from "../../providers/model/rateLimitsCache";
import { providerLabel } from "../model/providerCapabilities";
import {
  addDays,
  localDateKey,
  RANGE_LABELS,
  rangeWindow,
  sumTotals,
  USAGE_RANGES,
  type UsageRange,
} from "../model/usageAnalytics";
import {
  localTzOffsetMinutes,
  type HeatmapBucket,
  type UsageFilter,
} from "../model/usageApi";
import { useUsageData, type SeriesGranularity } from "../model/usageData";
import { usePiQuota } from "../model/piQuota";
import { useExtraQuotaSources } from "../model/quotaSources";
import { useCreditSpend } from "../model/creditSpend";
import { useUsageBudget } from "../../settings/model/usageBudget";
import { providerShare } from "../model/usageComparison";
import { usePreviousUsage } from "../model/usePreviousUsage";
import { useMonthToDateCost } from "../model/usageBudgetAlert";
import {
  quotaSnapshotInputs,
  useQuotaPoller,
  useQuotaRecorder,
} from "../model/quotaHistory";
import { costSeries, summarizeCosts } from "../model/usageCost";
import {
  usageExportCsv,
  usageExportFileName,
  usageExportJson,
  usageTurnsExportCsv,
} from "../model/usageExport";
import {
  DateTimePicker,
  parseLocalDateTime,
  toLocalDateTime,
} from "../../../shared/ui/DateTimePicker";
import { UsageBudgetGauge } from "./UsageBudgetGauge";
import { UsageDataTab } from "./UsageDataTab";
import { UsageDailyChart, type ChartUnit } from "./UsageDailyChart";
import { UsageAttributionPanel } from "./UsageAttributionPanel";
import { UsageHeatmap } from "./UsageHeatmap";
import { UsageLatencyChart } from "./UsageLatencyChart";
import { UsageSpendTrajectoryChart } from "./UsageSpendTrajectoryChart";
import { UsageKpiStrip } from "./UsageKpiStrip";
import { UsageBillingTab } from "./UsageBillingTab";
import { UsageModelTrend } from "./UsageModelTrend";
import { UsagePeakHours } from "./UsagePeakHours";
import { UsageProviderShare } from "./UsageProviderShare";
import { UsageModelShare } from "./UsageModelShare";
import { UsageModelsTab } from "./UsageModelsTab";
import { UsageQuotaSection } from "./UsageQuotaSection";
import { UsageQuotaTrend } from "./UsageQuotaTrend";

type Props = {
  tabbed?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  onClose: () => void;
  onToggleSidebar?: () => void;
};

const RANGE_OPTIONS = USAGE_RANGES.map((id) => ({
  value: id,
  label: RANGE_LABELS[id],
}));

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "analytics", label: "Analytics" },
  { id: "models", label: "Models & Cost" },
  { id: "billing", label: "Billing" },
  { id: "quota", label: "Quota" },
  { id: "data", label: "Data" },
] as const;

type UsageTab = (typeof TABS)[number]["id"];

const tabId = (tab: UsageTab) => `usage-tab-${tab}`;
const panelId = (tab: UsageTab) => `usage-panel-${tab}`;

const GHOST_ICON_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-md text-content/40 transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-ring";

const MENU_ITEM =
  "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40";

export function UsageView({
  tabbed = false,
  besideRail = false,
  compactRail = false,
  onClose,
  onToggleSidebar,
}: Props) {
  return (
    <div
      role="region"
      aria-label="Usage & Analytics"
      data-app-usage
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {!tabbed ? (
        <div
          data-app-view-header
          className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {besideRail ? null : (
            <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
            <ChartBreakoutSquare
              className="size-3.5 shrink-0 text-content/45"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate text-content">
              Usage &amp; Analytics
            </span>
          </div>
          {IS_MAC ? null : <WindowControls />}
        </div>
      ) : null}
      <UsageContent />
    </div>
  );
}

function UsageContent() {
  const [anchor] = useState(() => new Date());
  const [range, setRange] = useState<UsageRange>("30d");
  const [provider, setProvider] = useState("all");
  const [model, setModel] = useState("all");
  const granularity: SeriesGranularity = "day";
  const [mode, setMode] = useState<HeatmapBucket>("day");
  const [chartUnit, setChartUnit] = useState<ChartUnit>("tokens");
  const [tab, setTab] = useState<UsageTab>("overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountsVersion, setAccountsVersion] = useState(0);
  const [clearing, setClearing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"csv" | "json" | "turns-csv" | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [budgetRefresh, setBudgetRefresh] = useState(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  const exportTrigger = useRef<HTMLButtonElement | null>(null);
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const setScroller = useCallback(
    (element: HTMLDivElement | null) => {
      scroller.current = element;
      lockOverscroll(element);
    },
    [lockOverscroll],
  );

  useEffect(
    () => subscribeProviderAccounts(() => setAccountsVersion((value) => value + 1)),
    [],
  );

  const [customFrom, setCustomFrom] = useState<number | null>(null);
  const [customTo, setCustomTo] = useState<number | null>(null);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const customTriggerRef = useRef<HTMLButtonElement | null>(null);

  const handleRangeChange = (next: UsageRange) => {
    setRange(next);
    if (next === "custom") {
      if (!customFrom) {
        const now = Date.now();
        setCustomTo(now);
        setCustomFrom(now - 7 * 86400000);
      }
      setCustomPickerOpen(true);
    }
  };

  const tzOffsetMinutes = useMemo(() => localTzOffsetMinutes(), []);
  const rangeDates = useMemo(
    () => rangeWindow(range, anchor, customFrom, customTo),
    [range, anchor, customFrom, customTo],
  );

  const filters = useMemo<UsageFilter>(
    () => ({
      providers: provider === "all" ? [] : [provider],
      models: model === "all" ? [] : [model],
      from: rangeDates.from,
      to: rangeDates.to,
    }),
    [provider, model, rangeDates],
  );

  const heatmapWindow = useMemo(() => {
    const toDate = localDateKey(anchor);
    const fromDate = addDays(toDate, -364);
    const [fy, fm, fd] = fromDate.split("-").map(Number);
    const [ty, tm, td] = toDate.split("-").map(Number);
    return {
      from: new Date(fy, fm - 1, fd).getTime(),
      to: new Date(ty, tm - 1, td + 1).getTime(),
      fromDate,
      toDate,
    };
  }, [anchor]);

  const heatmapFilters = useMemo<UsageFilter>(
    () => ({
      providers: provider === "all" ? [] : [provider],
      models: model === "all" ? [] : [model],
      from: heatmapWindow.from,
      to: heatmapWindow.to,
    }),
    [provider, model, heatmapWindow],
  );

  const data = useUsageData({
    filters,
    heatmapFilters,
    granularity,
    tzOffsetMinutes,
  });
  const previous = usePreviousUsage({
    range,
    anchor,
    provider,
    model,
    tzOffsetMinutes,
    customFrom,
    customTo,
  });
  const accountUsage = useProviderAccountUsage(accountsVersion);
  const opencode = useCachedRateLimits("opencode");
  const pi = usePiQuota();
  const extra = useExtraQuotaSources();
  const workbuddy = useCreditSpend("codebuddy");
  const budget = useUsageBudget();
  const monthCost = useMonthToDateCost(budget.enabled, budgetRefresh);

  useEffect(() => {
    void loadRateLimits("opencode");
  }, []);

  const quotaInputs = useMemo(
    () =>
      quotaSnapshotInputs({
        accountUsage: accountUsage.usage,
        opencode,
        pi: pi.usage,
        hermes: extra.hermes,
        now: accountUsage.now,
      }),
    [accountUsage.usage, accountUsage.now, opencode, pi.usage, extra.hermes],
  );
  const quotaHistoryVersion = useQuotaRecorder(quotaInputs);
  const refreshQuota = useCallback(() => {
    accountUsage.refresh();
    void loadRateLimits("opencode", "default", true);
    pi.refresh();
    extra.refresh();
    workbuddy.refresh();
  }, [accountUsage.refresh, pi.refresh, extra.refresh, workbuddy.refresh]);
  useQuotaPoller(refreshQuota);

  const initialLoading = !data.ready && data.loading;

  const totals = useMemo(
    () => sumTotals(data.providerRows.map((row) => row.totals)),
    [data.providerRows],
  );
  const costSummary = useMemo(
    () => summarizeCosts(data.modelRows),
    [data.modelRows],
  );
  const costPoints = useMemo(() => costSeries(data.costRows), [data.costRows]);

  const providerOptions = useMemo(
    () => [
      { value: "all", label: "All providers" },
      ...data.options.providers.map((id) => ({
        value: id,
        label: providerLabel(id),
      })),
    ],
    [data.options.providers],
  );

  const modelOptions = useMemo(
    () => [
      { value: "all", label: "All models" },
      ...data.options.models
        .filter((entry) => provider === "all" || entry.provider === provider)
        .map((entry) => ({
          value: entry.id,
          label: entry.id,
          keywords: entry.provider ?? "",
        })),
    ],
    [data.options.models, provider],
  );

  const changeProvider = (value: string) => {
    setProvider(value);
    if (value === "all" || model === "all") return;
    const selected = data.options.models.find((entry) => entry.id === model);
    if (selected?.provider && selected.provider !== value) setModel("all");
  };

  const refreshAll = () => {
    void data.refresh();
    void loadRateLimits("opencode", "default", true);
    pi.refresh();
    extra.refresh();
    accountUsage.refresh();
    setBudgetRefresh((value) => value + 1);
  };
  const refreshing =
    data.loading ||
    accountUsage.refreshing ||
    pi.refreshing ||
    extra.refreshing ||
    opencode.status === "fetching";

  const selectTab = (next: UsageTab) => {
    setTab(next);
    if (scroller.current) scroller.current.scrollTop = 0;
  };

  const handleTabKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((entry) => entry.id === tab);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? TABS.length - 1
          : event.key === "ArrowRight"
            ? (index + 1) % TABS.length
            : event.key === "ArrowLeft"
              ? (index - 1 + TABS.length) % TABS.length
              : null;
    if (next === null) return;
    event.preventDefault();
    selectTab(TABS[next].id);
    event.currentTarget
      .querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  };

  const clearHistory = async () => {
    if (clearing) return;
    const confirmed = await ask(
      "This deletes every recorded turn for all providers on this device. Your conversations and provider quota are not affected.",
      {
        title: "Clear usage history",
        kind: "warning",
        okLabel: "Clear history",
        cancelLabel: "Cancel",
      },
    );
    if (!confirmed) return;
    selectTab("data");
    setClearing(true);
    setActionError(null);
    try {
      await data.clearHistory();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setClearing(false);
    }
  };

  const exportUsage = async (format: "csv" | "json" | "turns-csv") => {
    if (exporting) return;
    selectTab("data");
    setExporting(format);
    setExportStatus(null);
    setExportError(null);
    try {
      const meta = {
        generatedAt: Date.now(),
        from: rangeDates.from,
        to: rangeDates.to,
        tzOffsetMinutes,
        granularity,
        filters,
      };
      const ext = format === "json" ? "json" : "csv";
      const scope = format === "turns-csv" ? "turns" : "summary";
      const name = usageExportFileName(meta, ext, scope);
      const content =
        format === "csv"
          ? usageExportCsv(data.modelRows)
          : format === "turns-csv"
            ? usageTurnsExportCsv(data.turnRows)
            : usageExportJson(data, meta);
      const saved = await saveTextFile({
        defaultPath: name,
        content,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (saved) setExportStatus(`Exported ${name}`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(null);
    }
  };

  const noHistory =
    data.ready && data.optionsReady && !data.loading && data.dataSince === null && totals.turns === 0;
  const spansYears =
    rangeDates.fromDate.slice(0, 4) !== rangeDates.toDate.slice(0, 4);
  const chartWindow = {
    fromDate: range === "all" ? null : rangeDates.fromDate,
    toDate: range === "all" ? null : rangeDates.toDate,
  };
  const showsShare = initialLoading || providerShare(data.providerRows).length > 1;

  const pageBanner = data.error ? (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-state-danger/30 bg-state-danger/10 px-4 py-2.5 text-[12px] text-danger-fg"
    >
      <span className="min-w-0 flex-1 truncate">
        Could not load usage: {data.error}
      </span>
      <SecondaryButton onClick={() => void data.refresh()}>Retry</SecondaryButton>
    </div>
  ) : data.backfill?.state === "failed" ? (
    <div
      role="alert"
      className="rounded-xl border border-warn-fg/30 bg-warn-fg/10 px-4 py-2.5 text-[12px] text-warn-fg"
    >
      The background backfill stopped: {data.backfill.error ?? "unknown error"}.
      Existing history still loads.
    </div>
  ) : null;

  const overview =
    data.error && !data.ready ? null : noHistory && !initialLoading ? (
      <NoUsageYet />
    ) : (
      <div className="flex flex-col gap-4">
        <div className="usage-card usage-hero min-w-0 overflow-hidden rounded-2xl border border-content/10 bg-content/3">
          <UsageKpiStrip
            totals={totals}
            seriesRows={data.seriesRows}
            previousTotals={previous.totals}
            {...chartWindow}
            loading={initialLoading}
          />
          <UsageDailyChart
            bare
            seriesRows={data.seriesRows}
            costPoints={costPoints}
            unit={chartUnit}
            onUnitChange={setChartUnit}
            {...chartWindow}
            loading={initialLoading}
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <UsageModelShare rows={data.modelRows} loading={initialLoading} />
          <UsagePeakHours cells={data.hourCells} loading={initialLoading} />
        </div>
        <div className={`grid gap-4 ${showsShare && budget.enabled ? "lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" : ""}`}>
          {showsShare ? (
            <UsageProviderShare rows={data.providerRows} loading={initialLoading} />
          ) : null}
          <UsageBudgetGauge budget={budget} summary={monthCost.summary} loading={monthCost.loading} />
        </div>
      </div>
    );

  const panel =
    tab === "analytics" ? (
      <div className="flex flex-col gap-4" data-usage-analytics>
        <UsageHeatmap
          dayCells={data.dayCells}
          hourCells={data.hourCells}
          fromDate={heatmapWindow.fromDate}
          toDate={heatmapWindow.toDate}
          mode={mode}
          onModeChange={setMode}
          onSelectDate={(date) => {
            const [y, m, d] = date.split("-").map(Number);
            setCustomFrom(new Date(y, m - 1, d, 0, 0, 0, 0).getTime());
            setCustomTo(new Date(y, m - 1, d, 23, 59, 59, 999).getTime());
            setRange("custom");
          }}
          loading={initialLoading}
        />
        <UsageModelTrend rows={data.costRows} {...chartWindow} loading={initialLoading} />
        <UsageSpendTrajectoryChart
          costPoints={costPoints}
          costSummary={costSummary}
          budget={budget}
          loading={initialLoading}
        />
        <UsageLatencyChart
          seriesRows={data.seriesRows}
          turnRows={data.turnRows}
          {...chartWindow}
          loading={initialLoading}
        />
        <UsageAttributionPanel
          sessions={data.topSessions}
          models={data.modelRows}
          projects={data.topProjects}
          loading={initialLoading}
        />
      </div>
    ) : tab === "models" ? (
      <UsageModelsTab
        summary={costSummary}
        models={data.modelRows}
        turns={data.turnRows}
        projects={data.topProjects}
        includeYear={spansYears}
        loading={initialLoading}
      />
    ) : tab === "billing" ? (
      <UsageBillingTab models={data.modelRows} loading={initialLoading} />
    ) : tab === "quota" ? (
      <div className="flex flex-col gap-6">
        <UsageQuotaSection
          accountUsage={accountUsage}
          opencode={opencode}
          pi={pi.usage}
          fx={extra.fx}
          hermes={extra.hermes}
          workbuddy={workbuddy.spend}
          onRefresh={refreshQuota}
        />
        <UsageQuotaTrend inputs={quotaInputs} version={quotaHistoryVersion} />
      </div>
    ) : tab === "data" ? (
      <UsageDataTab
        dataSince={data.dataSince}
        backfill={data.backfill}
        clearing={clearing}
        actionError={actionError}
        exporting={exporting}
        exportStatus={exportStatus}
        exportError={exportError}
        onClear={() => void clearHistory()}
        onExport={(format) => void exportUsage(format)}
      />
    ) : (
      overview
    );

  return (
    <div
      ref={setScroller}
      className="min-h-0 flex-1 overflow-y-auto overscroll-none"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col px-4 pb-10 pt-7 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-content">Usage &amp; Analytics</h1>
        <div
          role="tablist"
          aria-label="Usage sections"
          onKeyDown={handleTabKeys}
          className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md bg-surface p-[3px]"
        >
          {TABS.map((entry) => (
            <PageTab
              key={entry.id}
              id={tabId(entry.id)}
              controls={panelId(entry.id)}
              label={entry.label}
              selected={tab === entry.id}
              onSelect={() => selectTab(entry.id)}
            />
          ))}
        </div>
        </div>
        <div className="usage-filter-bar sticky top-0 z-20 -mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-content/10 px-4 py-2.5 sm:-mx-8 sm:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Usage range"
              value={range}
              options={RANGE_OPTIONS}
              onChange={handleRangeChange}
              fitContent
            />
            {range === "custom" ? (
              <div className="relative">
                <button
                  ref={customTriggerRef}
                  type="button"
                  aria-label="Custom date range picker"
                  onClick={() => setCustomPickerOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-content/10 bg-surface px-2.5 text-[12px] font-medium text-content hover:bg-content/10 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span>
                    {rangeDates.fromDate} – {rangeDates.toDate}
                  </span>
                  <ChevronDown className="size-3 text-content-muted" strokeWidth={1.75} aria-hidden />
                </button>
                {customPickerOpen ? (
                  <Popover
                    anchor={customTriggerRef}
                    align="start"
                    className="w-72 p-3"
                    autoFocus
                    onDismiss={() => setCustomPickerOpen(false)}
                  >
                    <div className="flex flex-col gap-3 text-[12px]">
                      <div className="font-semibold text-content/80">
                        Custom date range
                      </div>
                      <div>
                        <label className="text-[11px] text-content-muted">
                          From
                        </label>
                        <DateTimePicker
                          value={
                            customFrom
                              ? toLocalDateTime(new Date(customFrom))
                              : toLocalDateTime(
                                  new Date(Date.now() - 7 * 86400000),
                                )
                          }
                          onChange={(val) => {
                            const parsed = parseLocalDateTime(val);
                            if (parsed) setCustomFrom(parsed.getTime());
                          }}
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-content-muted">To</label>
                        <DateTimePicker
                          value={
                            customTo
                              ? toLocalDateTime(new Date(customTo))
                              : toLocalDateTime(new Date())
                          }
                          onChange={(val) => {
                            const parsed = parseLocalDateTime(val);
                            if (parsed) setCustomTo(parsed.getTime());
                          }}
                        />
                      </div>
                      <div className="flex justify-end pt-1">
                        <SecondaryButton
                          onClick={() => setCustomPickerOpen(false)}
                        >
                          Done
                        </SecondaryButton>
                      </div>
                    </div>
                  </Popover>
                ) : null}
              </div>
            ) : null}
            <SearchableSelect
              label="Provider"
              value={provider}
              options={providerOptions}
              onChange={changeProvider}
              variant="pill"
              searchable={false}
            />
            <SearchableSelect
              label="Model"
              value={model}
              options={modelOptions}
              onChange={setModel}
              variant="pill"
            />
          </div>
          <div className="flex items-center gap-1">
          <button
            ref={exportTrigger}
            type="button"
            aria-label="Export or clear usage data"
            title="Export or clear usage data"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className={GHOST_ICON_BUTTON}
          >
            <MoreHorizontal
              className="size-3.5"
              strokeWidth={1.75}
              aria-hidden
            />
          </button>
          {menuOpen ? (
            <Popover
              anchor={exportTrigger}
              align="end"
              className="w-56 p-1"
              autoFocus
              onDismiss={() => setMenuOpen(false)}
            >
              <div
                role="menu"
                aria-label="Usage data actions"
                className="flex flex-col"
              >
                <MenuButton
                  disabled={exporting !== null}
                  onSelect={() => {
                    setMenuOpen(false);
                    void exportUsage("csv");
                  }}
                >
                  Export models (CSV)
                </MenuButton>
                <MenuButton
                  disabled={exporting !== null}
                  onSelect={() => {
                    setMenuOpen(false);
                    void exportUsage("turns-csv");
                  }}
                >
                  Export turns (CSV)
                </MenuButton>
                <MenuButton
                  disabled={exporting !== null}
                  onSelect={() => {
                    setMenuOpen(false);
                    void exportUsage("json");
                  }}
                >
                  Export usage (JSON)
                </MenuButton>
                <div role="separator" className="my-1 h-px bg-content/10" />
                <MenuButton
                  danger
                  disabled={exporting !== null || clearing}
                  onSelect={() => {
                    setMenuOpen(false);
                    void clearHistory();
                  }}
                >
                  Clear usage history…
                </MenuButton>
              </div>
            </Popover>
          ) : null}
          <button
            type="button"
            aria-label="Refresh usage, quota & cost"
            title="Refresh usage, quota & cost"
            onClick={refreshAll}
            className={GHOST_ICON_BUTTON}
          >
            <RefreshCw
              className={`size-3.5 ${refreshing ? "motion-safe:animate-spin" : ""}`}
              strokeWidth={1.75}
              aria-hidden
            />
          </button>
          </div>
        </div>

        <div
          id={panelId(tab)}
          role="tabpanel"
          aria-labelledby={tabId(tab)}
          tabIndex={0}
          className="flex flex-col gap-4 pt-5 focus-visible:outline-none"
        >
          {pageBanner}
          {panel}
        </div>
      </div>
    </div>
  );
}

function MenuButton({
  children,
  danger = false,
  disabled = false,
  onSelect,
}: {
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={`${MENU_ITEM} ${
        danger
          ? "text-danger-fg hover:bg-state-danger/10"
          : "text-content/80 hover:bg-content/10 hover:text-content"
      }`}
    >
      {children}
    </button>
  );
}

function NoUsageYet() {
  return (
    <section
      aria-label="No usage yet"
      className="flex flex-col items-center justify-center rounded-xl border border-content/10 bg-content/3 px-6 py-16 text-center"
    >
      <ChartBreakoutSquare
        className="size-8 text-content/25"
        strokeWidth={1.5}
        aria-hidden
      />
      <h2 className="mt-3 text-[15px] font-semibold text-content">
        No usage yet
      </h2>
      <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-content-muted">
        Usage appears after your first session.
      </p>
    </section>
  );
}
