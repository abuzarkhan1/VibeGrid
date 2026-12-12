import type { ModelRow, TopRow, TurnUsageRow } from "../model/usageApi";
import type { CostSummary } from "../model/usageCost";
import { TopModelsCard } from "./UsageCostSection";
import {
  ModelUsageTable,
  PerTurnProviderTable,
  TopProjectsCard,
} from "./UsageTables";

/** Models & Cost: spend leaders, per-model table, per-turn provider report, then project usage. */
export function UsageModelsTab({
  summary,
  models,
  turns,
  projects,
  loading = false,
  includeYear = false,
}: {
  summary: CostSummary;
  models: ModelRow[];
  turns?: TurnUsageRow[];
  projects: TopRow[];
  loading?: boolean;
  includeYear?: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <TopModelsCard summary={summary} loading={loading} />
      <ModelUsageTable
        rows={models}
        loading={loading}
        includeYear={includeYear}
      />
      <PerTurnProviderTable
        rows={turns ?? []}
        loading={loading}
        includeYear={includeYear}
      />
      <TopProjectsCard rows={projects} loading={loading} />
    </div>
  );
}
