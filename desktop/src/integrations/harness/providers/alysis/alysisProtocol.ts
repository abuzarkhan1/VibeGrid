import type {
  AgentModel,
  ModelSetting,
} from "../../../../features/sessions/model/models";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import {
  acpModelsFromSessionNew,
  asRecord,
  extractModelConfigId,
  readConfigOptions,
  stringField,
  type AcpPermissionRequest,
  type SessionConfigOption,
} from "../../core/acpProtocol";

export type { SessionConfigOption };
export {
  acpPromptBlocks as alysisPromptBlocks,
  acpSpawnCwd as alysisSpawnCwd,
  asRecord,
  autoPermissionOption,
  availableModesFromSessionSetup,
  eventsFromAcpUpdate,
  extractModelConfigId,
  permissionOptionId,
  permissionRequestFromAcp,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  stringField,
} from "../../core/acpProtocol";

export type AlysisModeId = "default" | "auto" | "read_only";

export type AlysisPermissionRequest = AcpPermissionRequest;

// EXTERNAL(Alysis Code): Advertising `_meta.alysis.aiSources: true` in `initialize`
// clientCapabilities opts into Alysis's multi-source model catalog (Alysis plan plus
// connected accounts and API-key profiles) with display names and the 12s gateway read window.
export const ALYSIS_CLIENT_CAPABILITIES_META = {
  alysis: { aiSources: true },
} as const;

// EXTERNAL(Alysis Code): `session/new` rejects `~` ("home directory is a broad workspace") and
// large non-project folders such as `/tmp` ("plain directory has many top-level entries").
export function isAlysisBroadWorkspaceError(detail: string): boolean {
  return /broad workspace|plain directory has many top-level entries/i.test(
    detail,
  );
}

// EXTERNAL(Alysis Code): `alysis acp` advertises three modes — `default` ("Ask for
// approval"), `auto` ("Approve for me") and `read_only` ("Read only"). There is no `plan`
// mode, so planning maps to `read_only` when the agent advertises it and never escalates to
// `auto`.
export function alysisModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): AlysisModeId {
  const has = (id: string) => availableModes.includes(id);
  if (planning) return has("read_only") ? "read_only" : "default";
  if (runtimeMode === "full-access" && has("auto")) return "auto";
  return "default";
}

const ALYSIS_PLAN_ALIASES = new Set(["auto", "maxi"]);

function findModelConfigOption(raw: unknown): Record<string, unknown> | undefined {
  const rec = asRecord(raw);
  const options = Array.isArray(rec?.configOptions) ? rec.configOptions : [];
  const modelId = extractModelConfigId(readConfigOptions(options));
  return (
    options
      .map(asRecord)
      .find(
        (item) =>
          (stringField(item ?? {}, "id") ??
            stringField(item ?? {}, "configId")) === modelId,
      ) ?? undefined
  );
}

// EXTERNAL(Alysis Code): When the Alysis plan's gateway listing times out inside
// `read_sources`, Alysis falls back to an offline plan group containing only `auto` (or
// `maxi`) with no concrete models; caching that stub permanently hides the plan catalog.
export function isDegradedAlysisPlanCatalog(
  raw: unknown,
  models: readonly AgentModel[],
): boolean {
  if (models.length === 0) return false;
  const modelOption = findModelConfigOption(raw);
  if (!Array.isArray(modelOption?.options)) return false;
  const hasPlanGroup = modelOption.options.some((entry) => {
    const group = asRecord(entry);
    const meta = asRecord(asRecord(group?._meta)?.alysis);
    return Array.isArray(group?.options) && meta?.kind === "plan";
  });
  if (!hasPlanGroup) return false;
  return models.every((model) =>
    ALYSIS_PLAN_ALIASES.has((model.nativeId ?? "").toLowerCase()),
  );
}

function modelChoice(entry: unknown): { value: string; label: string } | null {
  const rec = asRecord(entry);
  if (!rec) return null;
  const value =
    stringField(rec, "value") ??
    stringField(rec, "id") ??
    stringField(rec, "configId");
  if (!value) return null;
  const label =
    stringField(rec, "name") ?? stringField(rec, "label") ?? value;
  return { value, label };
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  const baseModels = acpModelsFromSessionNew(raw, "alysis");
  const modelOption = findModelConfigOption(raw);
  if (!Array.isArray(modelOption?.options)) return baseModels;

  const settingsByNativeId = new Map<string, ModelSetting[] | undefined>(
    baseModels.map((model) => [model.nativeId ?? "", model.settings]),
  );

  const nonEmptyGroups: Array<{
    id: string;
    name: string;
    items: Array<{ value: string; label: string }>;
  }> = [];
  let flatGroup:
    | { id: string; name: string; items: Array<{ value: string; label: string }> }
    | null = null;
  let sourceIndex = 0;
  for (const rawEntry of modelOption.options) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    if (Array.isArray(entry.options)) {
      const id = stringField(entry, "group") || `source-${sourceIndex++}`;
      const name = stringField(entry, "name") || id;
      const items = (entry.options as unknown[]).flatMap((item) => {
        const choice = modelChoice(item);
        return choice ? [choice] : [];
      });
      if (items.length > 0) nonEmptyGroups.push({ id, name, items });
      continue;
    }
    const choice = modelChoice(entry);
    if (!choice) continue;
    if (!flatGroup) {
      flatGroup = { id: "alysis", name: "Alysis", items: [] };
      nonEmptyGroups.push(flatGroup);
    }
    flatGroup.items.push(choice);
  }

  if (nonEmptyGroups.length === 0) return baseModels;

  const showProviderGroups =
    nonEmptyGroups.length > 1 || nonEmptyGroups[0].id !== "alysis";
  const deduped = new Map<string, AgentModel>();

  for (const group of nonEmptyGroups) {
    for (const { value, label } of group.items) {
      if (deduped.has(value)) continue;
      const settings = settingsByNativeId.get(value);
      deduped.set(value, {
        id: `alysis:${value}`,
        harness: "alysis",
        name: label,
        nativeId: value,
        ...(showProviderGroups
          ? { provider: { id: group.id, name: group.name } }
          : {}),
        ...(settings && settings.length > 0 ? { settings } : {}),
      });
    }
  }

  return [...deduped.values()];
}
