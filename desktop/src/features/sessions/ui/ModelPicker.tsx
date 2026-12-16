import {
  Check,
  ChevronDown,
  ChevronRight,
  Gauge,
  RotateCcw,
  Search,
  Star,
  Zap,
} from "../../../shared/ui/icons";
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  coerceModelPickerTab,
  getModelSnapshot,
  getPickerVisibilitySnapshot,
  hasLiveCatalog,
  isEffortSettingId,
  loadFavoriteModels,
  loadRecentModelChoices,
  modelsFor,
  resolveModel,
  saveFavoriteModels,
  showProviderInModelPicker,
  subscribeModels,
  subscribePickerVisibility,
  type AgentModel,
  type ModelPickerTab,
  type ModelSetting,
} from "../model/models";
import {
  buildNextCodexSettings,
  speedTierOptions,
  type SpeedTierOption,
} from "../model/serviceTier";
import {
  selectedProviderAccountId,
  subscribeProviderAccounts,
} from "../../providers/model/providerAccounts";
import { refreshCodexCatalog } from "../../../integrations/harness/providers/codex/codexCatalog";
import {
  isProviderHidden,
  projectProvidersRevision,
  subscribeProjectProviders,
} from "../model/projectProviders";
import {
  harnessUnavailableHint,
  subscribeHarnessAvailability,
  getHarnessAvailabilitySnapshot,
} from "../../../integrations/harness/core/availability";
import { useModelSource, type ModelSource } from "./modelSource";
import { HARNESSES, HARNESS_TITLE, type HarnessId } from "../model/session";
import {
  capabilitySummary,
  capabilitySummaryText,
} from "../../providers/model/providerCapabilitySummary";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { LAYER } from "../../../shared/lib/layers";
import { HarnessIcon } from "./HarnessIcon";
import { Popover, type PopoverDismissReason } from "../../../shared/ui/Popover";
import { MOD } from "../../../platform/tauri/platform";
import { keybindingPressed } from "../../settings/model/settings";
import { COMPOSER_MODES, type ComposerMode } from "./modeCommands";
import "./ModelPicker.css";

type ModePickerProps = {
  choices: readonly ComposerMode[];
  value: ComposerMode;
  onChange: (mode: ComposerMode) => void;
};

type Props = {
  modes?: ModePickerProps;
  harness: HarnessId;
  model: string;
  values: Record<string, string>;
  /** Project whose disabled providers are hidden from the picker. */
  project?: string;
  /**
   * Provider account whose catalog gates the models and tiers (e.g. Codex
   * Ultrafast). Defaults to the project's selected account for local codex.
   */
  accountId?: string;
  /** Hide option rows from the menu when they render as pills beside the picker. */
  hideSettings?: boolean;
  /** Limit provider tabs for surfaces that only support one harness. */
  allowedHarnesses?: readonly HarnessId[];
  hotkeys?: boolean;
  /** Which way the menus open; the composer sits low, so they open up. */
  side?: "top" | "bottom";
  /**
   * `plain` drops the pill for rows like a details panel's property list;
   * `text` is just the provider and name, for a quiet row beneath a chat
   * input.
   */
  variant?: Variant;
  /** Action label for recovery surfaces that open the same model chooser. */
  triggerLabel?: string;
  /**
   * Classes for the trigger's text, so a narrow surface can hide it and keep
   * just the icon; the button's label still names the choice.
   */
  labelClassName?: string;
  onChange: (harness: HarnessId, model: string) => void;
  onSettingsChange: (settings: Record<string, string>) => void;
  onClose?: () => void;
};

type Variant = "pill" | "plain" | "text" | "ghost";

type MenuEntry =
  | { kind: "setting"; setting: ModelSetting }
  | { kind: "model" }
  | { kind: "mode" };

type Submenu =
  | { kind: "setting"; setting: ModelSetting }
  | { kind: "models" }
  | { kind: "modes" };

type RecentMenu = { models: AgentModel[] };

type ModelGroup = {
  id: string;
  name?: string;
  models: Array<{ item: AgentModel; index: number }>;
};

const MENU_WIDTH = 250;
const MODEL_MENU_WIDTH = 310;
const SETTING_MENU_WIDTH = 210;
const SUBMENU_OVERLAP = -4;
const SELF = "[data-model-picker]";

const PROVIDER_TAB_SIZE = 32;
const PROVIDER_TAB_GAP = 4;
const PROVIDER_RAIL_PADDING = 12;
const MODEL_MENU_HEIGHT =
  (HARNESSES.length + 1) * PROVIDER_TAB_SIZE +
  HARNESSES.length * PROVIDER_TAB_GAP +
  PROVIDER_RAIL_PADDING;
const MODEL_MENU_FRAME_HEIGHT = MODEL_MENU_HEIGHT + 2;

const SETTING_ORDER = [
  "fast",
  "lead",
  "effort",
  "sidekick",
  "reasoning",
  "reasoningEffort",
  "serviceTier",
  "thinking",
  "variant",
  "agent",
  "context",
];

/** Toolbar pill order: reasoning level first, then the remaining controls. */
const PILL_ORDER = [
  "effort",
  "reasoning",
  "reasoningEffort",
  "variant",
  "lead",
  "sidekick",
  "fast",
  "thinking",
  "serviceTier",
  "context",
];

function isEffortSetting(setting: ModelSetting): boolean {
  return isEffortSettingId(setting.id);
}

function effortTileTone(
  setting: ModelSetting,
  value: string,
): "ultra" | "max" | undefined {
  if (!isEffortSetting(setting)) return undefined;
  const normalized = value.toLowerCase();
  return normalized === "ultra"
    ? "ultra"
    : normalized === "max"
      ? "max"
      : undefined;
}

const EFFORT_TILE_COLUMNS = 32;
const EFFORT_TILE_ROWS = 5;

function EffortTileShimmer() {
  return (
    <span className="codex-effort-tiles" aria-hidden="true">
      {Array.from(
        { length: EFFORT_TILE_COLUMNS * EFFORT_TILE_ROWS },
        (_, index) => {
          const column = index % EFFORT_TILE_COLUMNS;
          const row = Math.floor(index / EFFORT_TILE_COLUMNS);
          const centerColumn = (EFFORT_TILE_COLUMNS - 1) / 2;
          const centerRow = (EFFORT_TILE_ROWS - 1) / 2;
          const distance = Math.hypot(
            (column - centerColumn) / centerColumn,
            (row - centerRow) / centerRow,
          );
          const filled = (index * 73 + index * index * 19 + 23) % 101 < 65;
          return (
            <span
              key={index}
              className={`codex-effort-tile${filled ? " codex-effort-tile--filled" : ""}`}
              style={{ "--tile-distance": distance } as React.CSSProperties}
            />
          );
        },
      )}
    </span>
  );
}

function effortSetting(model: AgentModel): ModelSetting | undefined {
  return model.settings?.find(
    (setting) => setting.kind === "select" && isEffortSetting(setting),
  );
}

/** The effort control becomes a slider when the model exposes a real ladder. */
function effortSliderSetting(model: AgentModel): ModelSetting | undefined {
  const setting = effortSetting(model);
  return setting && setting.options.length > 1 ? setting : undefined;
}

const EFFORT_RANK: Record<string, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  "extra-high": 5,
  max: 6,
  ultracode: 6,
  ultra: 7,
  ultrathink: 7,
};

/**
 * The slider always reads low → max. Catalogs that declare the ladder highest
 * first (Grok lists Extra High before Low) are reversed; every other order is
 * the provider's own and stays untouched.
 */
function effortLadder(setting: ModelSetting): ModelSetting["options"] {
  const options = setting.options;
  if (options.length < 2) return options;
  const first = EFFORT_RANK[options[0].value.toLowerCase()];
  const last = EFFORT_RANK[options[options.length - 1].value.toLowerCase()];
  if (first == null || last == null || first <= last) return options;
  return [...options].reverse();
}

function EffortSliderCard({
  setting,
  values,
  onSettingsChange,
}: {
  setting: ModelSetting;
  values: Record<string, string>;
  onSettingsChange: (settings: Record<string, string>) => void;
}) {
  const ladder = effortLadder(setting);
  const value = settingValue(setting, values);
  const selectedIndex = ladder.findIndex((option) => option.value === value);
  const index = selectedIndex >= 0 ? selectedIndex : 0;
  const active = ladder[index];
  const defaultIndex = Math.max(
    ladder.findIndex((option) => option.value === setting.value),
    0,
  );
  const lastIndex = Math.max(ladder.length - 1, 0);
  const progress = lastIndex > 0 ? index / lastIndex : 0;
  const atMax = selectedIndex >= 0 && lastIndex > 0 && index === lastIndex;
  const pick = (next: number) => {
    const option = ladder[next];
    if (!option || option.value === value) return;
    onSettingsChange({ ...values, [setting.id]: option.value });
  };

  return (
    <div className="px-1 pb-1 pt-1" data-slot="effort-slider-card">
      <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_1.5rem] items-center gap-1">
        <span aria-hidden="true" className="size-6" />
        <span
          className="truncate text-center text-[12px] font-medium text-accent"
          data-slot="effort-slider-label"
        >
          {active?.label ?? value}
        </span>
        <button
          type="button"
          aria-label="Reset effort to default"
          title="Reset to default"
          disabled={index === defaultIndex}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(defaultIndex)}
          className="flex size-6 shrink-0 items-center justify-center rounded-lg text-content/50 transition-colors hover:bg-content/6 hover:text-content disabled:pointer-events-none disabled:opacity-35"
        >
          <RotateCcw className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <div
        className={`picker-effort-slider mt-1${atMax ? " is-max" : ""}`}
        style={{ "--picker-effort-progress": progress } as React.CSSProperties}
      >
        <span aria-hidden="true" className="picker-effort-slider-rail">
          <span className="picker-effort-slider-track">
            <span
              className={`picker-effort-slider-fill${index === 0 ? " is-at-min" : ""}`}
            />
            <span className="picker-effort-slider-marks">
              {ladder.map((option, markIndex) => (
                <span
                  key={option.value}
                  className={`picker-effort-slider-mark${markIndex <= index ? " is-filled" : ""}`}
                  style={
                    {
                      "--picker-effort-step":
                        lastIndex > 0 ? markIndex / lastIndex : 0,
                    } as React.CSSProperties
                  }
                />
              ))}
            </span>
          </span>
          <span className="picker-effort-slider-thumb" />
        </span>
        <input
          type="range"
          min={0}
          max={lastIndex}
          step={1}
          value={index}
          aria-label={settingLabel(setting)}
          aria-valuetext={active?.label ?? value}
          onChange={(event) => pick(Number(event.target.value))}
          className="picker-effort-slider-input"
        />
      </div>
    </div>
  );
}

function pickerSettings(model: AgentModel): ModelSetting[] {
  return [...menuVisibleSettings(model)].sort((a, b) => {
    const ai = SETTING_ORDER.indexOf(a.id);
    const bi = SETTING_ORDER.indexOf(b.id);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
}

/** Settings without the OpenCode agent row, which never shows in the menu. */
function menuVisibleSettings(model: AgentModel): ModelSetting[] {
  return (model.settings ?? []).filter(
    (setting) => !(model.harness === "opencode" && setting.id === "agent"),
  );
}

/** Standalone toolbar pills, reasoning level first. */
function pillSettings(model: AgentModel): ModelSetting[] {
  return [...menuVisibleSettings(model)].sort((a, b) => {
    const ai = PILL_ORDER.indexOf(a.id);
    const bi = PILL_ORDER.indexOf(b.id);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
}

function settingLabel(setting: ModelSetting): string {
  if (setting.id === "effort" || setting.id === "reasoning") return "Effort";
  // VibeGrid's Speed menu replaces the raw tier select once Ultrafast exists.
  if (setting.id === "serviceTier" && speedTierOptions(setting)) return "Speed";
  return setting.label;
}

/**
 * Menu options for a setting: the Standard/Fast/Ultrafast Speed trio when the
 * Codex catalog advertises ultrafast, otherwise the catalog's own options.
 */
function settingMenuOptions(
  setting: ModelSetting,
): SpeedTierOption[] | ModelSetting["options"] {
  return speedTierOptions(setting) ?? setting.options;
}

/** Lucide-style bolt used by the stacked Ultrafast badge. */
const ULTRAFAST_ZAP_PATH =
  "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z";

/**
 * Stacked-bolt Ultrafast badge, the SVG twin of VibeGrid's UltrafastModeIcon:
 * a rear echo bolt with a gap cut where the foreground bolt overlaps it.
 */
function UltrafastBadge({ className = "size-3.5" }: { className?: string }) {
  const maskId = useId();
  return (
    <svg
      viewBox="0 0 28 24"
      className={`${className} shrink-0`}
      aria-hidden="true"
      fill="currentColor"
      data-ultrafast-badge
    >
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="28"
          height="24"
        >
          <rect x="0" y="0" width="28" height="24" fill="white" />
          <path d={ULTRAFAST_ZAP_PATH} fill="black" />
        </mask>
      </defs>
      <path
        d={ULTRAFAST_ZAP_PATH}
        transform="translate(4.5 0)"
        opacity="0.45"
        mask={`url(#${maskId})`}
      />
      <path d={ULTRAFAST_ZAP_PATH} />
    </svg>
  );
}

/** True when the values select Codex Ultrafast on a model that offers it. */
function ultrafastSelected(
  model: AgentModel,
  values: Record<string, string>,
): boolean {
  return (
    model.harness === "codex" &&
    values.serviceTier === "ultrafast" &&
    (model.settings?.some(
      (setting) =>
        setting.id === "serviceTier" &&
        setting.options.some((option) => option.value === "ultrafast"),
    ) ??
      false)
  );
}

function settingValue(
  setting: ModelSetting,
  values: Record<string, string>,
): string {
  return values[setting.id] ?? setting.value;
}

function settingValueLabel(
  setting: ModelSetting,
  values: Record<string, string>,
): string {
  const value = settingValue(setting, values);
  return (
    setting.options.find((option) => option.value === value)?.label ?? value
  );
}

function recentMenuModels(
  current: AgentModel,
  source: ModelSource,
): AgentModel[] {
  const models = loadRecentModelChoices().flatMap((choice) => {
    const item = source.find(choice.model);
    return item?.harness === choice.harness ? [item] : [];
  });
  if (!models.some((item) => item.id === current.id)) models.push(current);
  return models.slice(0, 6);
}

/** Harness tabs whose catalog names upstream providers list models under them. */
function groupsByProvider(tab: ModelPickerTab, models: AgentModel[]): boolean {
  return tab !== "favorites" && models.some((item) => item.provider);
}

/** Use the upstream provider when present, otherwise the model's harness. */
function modelProvider(item: AgentModel): { id: string; name: string } {
  return (
    item.provider ?? { id: item.harness, name: HARNESS_TITLE[item.harness] }
  );
}

/**
 * Keeps each provider's models contiguous (in first-seen provider order) so
 * keyboard navigation, which walks this list, matches the grouped headings.
 */
function inProviderOrder(
  tab: ModelPickerTab,
  models: AgentModel[],
): AgentModel[] {
  if (!groupsByProvider(tab, models)) return models;
  const groups = new Map<string, AgentModel[]>();
  for (const item of models) {
    const id = modelProvider(item).id;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return [...groups.values()].flat();
}

/** Build provider headings while retaining each model's keyboard navigation index. */
function modelGroups(tab: ModelPickerTab, models: AgentModel[]): ModelGroup[] {
  if (!groupsByProvider(tab, models)) {
    return [
      {
        id: "models",
        models: models.map((item, index) => ({ item, index })),
      },
    ];
  }

  const groups = new Map<string, ModelGroup>();
  models.forEach((item, index) => {
    const provider = modelProvider(item);
    let group = groups.get(provider.id);
    if (!group) {
      group = { id: provider.id, name: provider.name, models: [] };
      groups.set(provider.id, group);
    }
    group.models.push({ item, index });
  });
  return [...groups.values()];
}

/** Model selection and settings control shared by the composer and session toolbar. */
export function ModelPicker({
  modes,
  harness,
  model,
  values,
  project,
  accountId,
  hideSettings = false,
  allowedHarnesses,
  hotkeys = false,
  side = "top",
  variant = "pill",
  triggerLabel,
  labelClassName = "",
  onChange,
  onSettingsChange,
  onClose,
}: Props) {
  const source = useModelSource();
  const catalogVersion = useSyncExternalStore(
    subscribeModels,
    getModelSnapshot,
    getModelSnapshot,
  );
  // Re-render when the account list or the project's account selection moves.
  const [accountsVersion, setAccountsVersion] = useState(0);
  useEffect(
    () => subscribeProviderAccounts(() => setAccountsVersion((v) => v + 1)),
    [],
  );
  void accountsVersion;
  // Only local catalogs are account-scoped; a remote source supplies its own.
  const catalogAccount =
    source.id == null && harness === "codex"
      ? (accountId ?? selectedProviderAccountId("codex", project))
      : undefined;
  const accountScoped = catalogAccount != null && catalogAccount !== "default";
  useEffect(() => {
    if (accountScoped && !hasLiveCatalog("codex", catalogAccount)) {
      void refreshCodexCatalog(catalogAccount);
    }
  }, [accountScoped, catalogAccount]);
  // Re-render tabs and rows when a probe flips a provider's availability.
  useSyncExternalStore(
    subscribeHarnessAvailability,
    getHarnessAvailabilitySnapshot,
    getHarnessAvailabilitySnapshot,
  );
  const visibilityVersion = useSyncExternalStore(
    subscribePickerVisibility,
    getPickerVisibilitySnapshot,
    getPickerVisibilitySnapshot,
  );
  const projectVersion = useSyncExternalStore(
    subscribeProjectProviders,
    projectProvidersRevision,
    projectProvidersRevision,
  );
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ModelPickerTab>(harness);
  const [active, setActive] = useState(0);
  const [activeModel, setActiveModel] = useState(0);
  const [activeSetting, setActiveSetting] = useState(0);
  const [recentMenu, setRecentMenu] = useState<RecentMenu | null>(null);
  const [recentActive, setRecentActive] = useState(0);
  const [submenu, setSubmenu] = useState<Submenu | null>(null);
  const [activeRow, setActiveRow] = useState<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(loadFavoriteModels);
  const recentMenuId = useId();
  const submenuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const openRef = useRef(open);
  const recentOpenRef = useRef(recentMenu != null);
  const currentRef = useRef<AgentModel | null>(null);
  const lastHotkey = useRef(0);
  onCloseRef.current = onClose;
  openRef.current = open;
  recentOpenRef.current = recentMenu != null;

  const current = accountScoped
    ? resolveModel(harness, model, catalogAccount)
    : source.resolve(harness, model);
  currentRef.current = current;
  const sliderEffort = hideSettings ? undefined : effortSliderSetting(current);
  const settings = useMemo(() => {
    void catalogVersion;
    // In beside-picker mode every option row renders as a toolbar pill, so the
    // menu lists models only. The effort slider owns its setting in the footer.
    if (hideSettings) return [];
    return pickerSettings(current).filter(
      (setting) => setting !== sliderEffort,
    );
  }, [catalogVersion, current, hideSettings, sliderEffort]);
  const showModelDirectly = hideSettings && !modes;
  const hasModes = !!modes;
  const entries = useMemo<MenuEntry[]>(() => {
    const settingRows = settings.map((setting) => ({
      kind: "setting" as const,
      setting,
    }));
    return hasModes
      ? [{ kind: "mode" }, { kind: "model" }, ...settingRows]
      : [...settingRows, { kind: "model" }];
  }, [settings, hasModes]);

  const triggerEffortSetting = hideSettings
    ? undefined
    : effortSetting(current);
  const triggerEffortLabel = triggerEffortSetting
    ? settingValueLabel(triggerEffortSetting, values)
    : undefined;
  const triggerModelName =
    current.harness === "claude"
      ? current.name.replace(/^Claude /, "")
      : current.name;
  const triggerUltrafast = ultrafastSelected(current, values);
  const triggerTitle = [
    HARNESS_TITLE[current.harness],
    current.provider?.name,
    current.name,
    triggerEffortLabel,
    triggerUltrafast ? "Ultrafast" : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const pickerHarnesses = useMemo(() => {
    void visibilityVersion;
    void projectVersion;
    return HARNESSES.filter(
      (id) =>
        (!allowedHarnesses || allowedHarnesses.includes(id)) &&
        !isProviderHidden(project, id) &&
        showProviderInModelPicker(id),
    );
  }, [allowedHarnesses, visibilityVersion, projectVersion, project]);
  const providerKey = pickerHarnesses.join(",");
  const visibleTab = coerceModelPickerTab(tab, (id) =>
    pickerHarnesses.includes(id),
  );

  const visibleModels = useMemo(() => {
    void catalogVersion;
    void accountsVersion;
    const needle = query.trim().toLowerCase();
    const pool =
      visibleTab === "favorites"
        ? favorites
            .map((id) => source.find(id))
            .filter(
              (item): item is AgentModel =>
                item != null && pickerHarnesses.includes(item.harness),
            )
        : accountScoped && visibleTab === "codex"
          ? modelsFor("codex", catalogAccount)
          : source.modelsFor(visibleTab);
    const matches = needle
      ? pool.filter((item) =>
          `${item.name} ${HARNESS_TITLE[item.harness]} ${item.provider?.name ?? ""} ${item.provider?.id ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : pool;
    return inProviderOrder(visibleTab, matches);
  }, [
    source,
    catalogVersion,
    accountsVersion,
    accountScoped,
    catalogAccount,
    favorites,
    providerKey,
    query,
    visibleTab,
  ]);

  const dismiss = (restore: boolean) => {
    setOpen(false);
    setRecentMenu(null);
    setSubmenu(null);
    if (restore) onCloseRef.current?.();
  };

  const togglePicker = () => {
    if (openRef.current) dismiss(true);
    else {
      setRecentMenu(null);
      setOpen(true);
    }
  };

  const openRecentMenu = () => {
    const selected = currentRef.current;
    if (!selected) return;
    const models = recentMenuModels(selected, source);
    const selectedIndex = models.findIndex((item) => item.id === selected.id);
    setOpen(false);
    setSubmenu(null);
    setRecentActive(selectedIndex >= 0 ? selectedIndex : 0);
    setRecentMenu({ models });
  };

  const toggleRecentMenu = () => {
    if (recentOpenRef.current) {
      setRecentMenu(null);
      onCloseRef.current?.();
    } else {
      openRecentMenu();
    }
  };

  const toggleFromHotkey = () => {
    const now = performance.now();
    if (now - lastHotkey.current < 80) return;
    lastHotkey.current = now;
    toggleRecentMenu();
  };

  useEffect(() => {
    if (!open) return;
    source.refresh([current.harness]);
    setTab(
      coerceModelPickerTab(current.harness, (id) =>
        pickerHarnesses.includes(id),
      ),
    );
    setActive(0);
    // Beside-picker mode leaves only the Model row; open its list directly
    // instead of making it one more hover step.
    setSubmenu(showModelDirectly ? { kind: "models" } : null);
    setQuery("");
    setFavorites(loadFavoriteModels());
  }, [open, current.harness, showModelDirectly]);

  useEffect(() => {
    if (visibleTab === tab) return;
    setTab(visibleTab);
  }, [tab, visibleTab]);

  useEffect(() => {
    if (!open || submenu?.kind !== "models" || visibleTab === "favorites") {
      return;
    }
    source.refresh([visibleTab]);
  }, [open, submenu?.kind, visibleTab]);

  useEffect(() => {
    if (!open) return;
    setActive((index) => Math.min(index, Math.max(0, entries.length - 1)));
  }, [entries.length, open]);

  useEffect(() => {
    if (!open || submenu?.kind !== "models") return;
    const index = visibleModels.findIndex((item) => item.id === current.id);
    setActiveModel(index >= 0 ? index : 0);
  }, [open, submenu?.kind, query, visibleModels, current.id]);

  useEffect(() => {
    if (submenu?.kind !== "setting") return;
    const value = settingValue(submenu.setting, values);
    const index = settingMenuOptions(submenu.setting).findIndex(
      (option) => option.value === value,
    );
    setActiveSetting(index >= 0 ? index : 0);
  }, [submenu, values]);

  useEffect(() => {
    const inBlockingUi = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      if (target.closest(".vibegrid-terminal")) return true;
      return Boolean(
        target.closest(
          "[data-file-picker], [data-branch-picker], [data-skill-picker], [data-mention-picker], [data-access-picker], [data-model-control]",
        ),
      );
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      const defaultSwitch =
        mod &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "." || event.code === "Period");
      if (
        hotkeys &&
        keybindingPressed("App: Switch Model", event, defaultSwitch)
      ) {
        if (!openRef.current && inBlockingUi(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        toggleFromHotkey();
        return;
      }
    };

    const onMenu = () => {
      if (!hotkeys) return;
      if (inBlockingUi(document.activeElement)) return;
      toggleFromHotkey();
    };

    window.addEventListener("keydown", onKey, true);
    window.addEventListener("open_model_picker", onMenu);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("open_model_picker", onMenu);
    };
  }, [hotkeys, source]);

  const setSetting = (setting: ModelSetting, value: string) => {
    // Codex speed is exclusive: an ultrafast pick strips any legacy fast flag.
    onSettingsChange(
      setting.id === "serviceTier"
        ? buildNextCodexSettings(values, { serviceTier: value })
        : { ...values, [setting.id]: value },
    );
  };

  // A starred pick or a ladder pick in footer-slider mode leaves the panel open.
  // Re-picking the current model closes it.
  const keepsOpenFor = (item: AgentModel): boolean =>
    item.id !== current.id &&
    (favorites.includes(item.id) ||
      (sliderEffort != null && effortSliderSetting(item) != null));

  const pickModel = (item: AgentModel, keepOpen = false) => {
    if (!source.available(item.harness)) return;
    onChange(item.harness, item.id);
    if (!keepOpen) dismiss(true);
  };

  useEffect(() => {
    if (!recentMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setRecentActive(
          (index) =>
            (index + direction + recentMenu.models.length) %
            recentMenu.models.length,
        );
        return;
      }
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        setRecentActive(
          event.key === "Home" ? 0 : recentMenu.models.length - 1,
        );
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      const item = recentMenu.models[recentActive];
      if (item) pickModel(item);
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recentActive, recentMenu]);

  const pickSetting = (setting: ModelSetting, value: string) => {
    setSetting(setting, value);
    dismiss(true);
  };

  const toggleFavorite = (id: string) => {
    setFavorites((previous) => {
      const next = previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id];
      saveFavoriteModels(next);
      return next;
    });
  };

  const selectTab = (next: ModelPickerTab) => {
    setTab(next);
    setQuery("");
    setActiveModel(0);
  };

  const showEntrySubmenu = (entry: MenuEntry) => {
    if (entry.kind !== "setting") {
      setSubmenu({ kind: entry.kind === "mode" ? "modes" : "models" });
      return;
    }
    if (entry.setting.kind === "select") {
      setSubmenu({ kind: "setting", setting: entry.setting });
      return;
    }
    setSubmenu(null);
  };

  const focusEntry = (menu: HTMLElement, index: number) => {
    setSubmenu(null);
    setActive(index);
    menu
      .querySelector<HTMLButtonElement>(`[data-model-control-index="${index}"]`)
      ?.focus({ preventScroll: true });
  };

  const moveEntry = (menu: HTMLElement, direction: 1 | -1) => {
    focusEntry(menu, (active + direction + entries.length) % entries.length);
  };

  const settingOptions =
    submenu?.kind === "setting" ? settingMenuOptions(submenu.setting) : [];
  const activeSettingIndex = Math.min(
    activeSetting,
    Math.max(0, settingOptions.length - 1),
  );
  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === "Home" || event.key === "End") {
      if (submenu?.kind === "setting") {
        event.preventDefault();
        if (settingOptions.length === 0) return;
        setActiveSetting(event.key === "Home" ? 0 : settingOptions.length - 1);
        return;
      }
      if (submenu) return;
      event.preventDefault();
      focusEntry(
        event.currentTarget,
        event.key === "Home" ? 0 : entries.length - 1,
      );
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (submenu?.kind === "models") {
        setActiveModel((index) =>
          Math.min(visibleModels.length - 1, index + 1),
        );
      } else if (submenu?.kind === "setting") {
        if (settingOptions.length === 0) return;
        setActiveSetting(
          Math.min(settingOptions.length - 1, activeSettingIndex + 1),
        );
      } else {
        moveEntry(event.currentTarget, 1);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (submenu?.kind === "models") {
        setActiveModel((index) => Math.max(0, index - 1));
      } else if (submenu?.kind === "setting") {
        if (settingOptions.length === 0) return;
        setActiveSetting(Math.max(0, activeSettingIndex - 1));
      } else {
        moveEntry(event.currentTarget, -1);
      }
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const entry = entries[active];
      if (entry) showEntrySubmenu(entry);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSubmenu(null);
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (submenu?.kind === "models") {
      const item = visibleModels[activeModel];
      if (item) pickModel(item);
      return;
    }
    if (submenu?.kind === "setting") {
      const option = settingOptions[activeSettingIndex];
      if (option) pickSetting(submenu.setting, option.value);
      return;
    }
    const entry = entries[active];
    if (!entry) return;
    if (entry.kind !== "setting" || entry.setting.kind === "select") {
      showEntrySubmenu(entry);
      return;
    }
    const value = settingValue(entry.setting, values);
    setSetting(entry.setting, value === "true" ? "false" : "true");
  };

  const showSubmenu =
    open &&
    submenu != null &&
    activeRow != null &&
    activeRow.dataset.modelControlIndex === String(active);

  const modeLabel =
    modes && modes.value !== "standard"
      ? COMPOSER_MODES[modes.value].label
      : undefined;
  const changeMode = (next: ComposerMode) => {
    modes?.onChange(next);
    dismiss(true);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        data-model-picker-trigger
        title={
          triggerLabel
            ? `${triggerLabel} · ${triggerTitle}`
            : `${triggerTitle} · Recent models: right-click or ${MOD}.`
        }
        aria-label={
          triggerLabel ??
          `${HARNESS_TITLE[current.harness]}${
            current.provider ? `, ${current.provider.name},` : ""
          } ${current.name}${
            triggerEffortLabel ? `, effort ${triggerEffortLabel}` : ""
          }${triggerUltrafast ? ", Ultrafast" : ""}${modeLabel ? `, Mode: ${modeLabel}` : ""}`
        }
        aria-keyshortcuts={`${MOD}.`}
        aria-expanded={open || recentMenu != null}
        aria-haspopup={showModelDirectly ? "dialog" : "menu"}
        onMouseDown={(event) => event.preventDefault()}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openRecentMenu();
        }}
        onClick={() => togglePicker()}
        className={
          variant === "text"
            ? textControlClass(open, "shrink-0 gap-1.5")
            : variant === "ghost"
              ? `flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2 text-[12.5px] transition-colors ${
                  open
                    ? "bg-content/[.08] text-content"
                    : "text-content/85 hover:bg-content/[.06] hover:text-content"
                }`
              : variant === "plain"
                ? `-mx-1.5 flex h-7 shrink-0 items-center gap-2 rounded-md px-1.5 text-[12px] text-content/85 ${
                    open ? "bg-content/8" : "hover:bg-content/6"
                  }`
                : `flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2 ${
                    open
                      ? "bg-selection text-content"
                      : "bg-selection text-content hover:bg-selection-hover"
                  }`
        }
      >
        <HarnessIcon
          harness={current.harness}
          className={`${variant === "pill" ? "size-4" : "size-3.5"} shrink-0`}
        />
        <span
          data-model-picker-label
          className={`whitespace-nowrap ${variant === "pill" ? "text-[11px]" : ""} ${labelClassName}`}
        >
          {triggerLabel ?? triggerModelName}
        </span>
        {!triggerLabel && triggerEffortLabel ? (
          <span
            className={`shrink-0 text-content-muted ${variant === "pill" ? "text-[11px]" : ""} ${labelClassName}`}
          >
            {triggerEffortLabel}
          </span>
        ) : null}
        {triggerUltrafast ? (
          <UltrafastBadge
            className={variant === "pill" ? "size-3.5" : "size-3"}
          />
        ) : null}
        {modeLabel ? (
          <span
            data-active-composer-mode
            className="max-w-24 truncate border-l border-content/15 pl-1.5 text-[11px] font-medium text-accent"
          >
            {modeLabel}
          </span>
        ) : null}
        {variant === "text" ? null : (
          <ChevronDown
            className={`size-3 shrink-0 text-content/50 ${open ? "rotate-180" : ""}`}
            strokeWidth={1.75}
          />
        )}
      </button>

      {open && showModelDirectly ? (
        <ModelFlyout
          anchor={button}
          side={side}
          autoFocusSearch
          onDismiss={(reason) => dismiss(reason === "escape")}
          harnesses={pickerHarnesses}
          tab={visibleTab}
          models={visibleModels}
          currentId={current.id}
          active={activeModel}
          query={query}
          favorites={favorites}
          searchRef={search}
          onQuery={setQuery}
          onSelectTab={selectTab}
          onActive={setActiveModel}
          onPick={(item) => pickModel(item, keepsOpenFor(item))}
          onToggleFavorite={toggleFavorite}
        />
      ) : null}

      {open && !showModelDirectly ? (
        <>
          <Popover
            anchor={button}
            side={side}
            width={MENU_WIDTH}
            autoFocus
            ignore={SELF}
            onDismiss={(reason) => dismiss(reason === "escape")}
            role="menu"
            aria-label="Model and settings"
            tabIndex={-1}
            onKeyDown={onMenuKey}
            data-model-picker
            rounded="rounded-2xl" className="compact-popover__content"
          >
            {entries.map((entry, index) => {
              const highlighted = index === active;
              if (entry.kind !== "setting") {
                const isMode = entry.kind === "mode";
                const mode = COMPOSER_MODES[modes?.value ?? "standard"];
                return (
                  <button
                    key={entry.kind}
                    data-mode-picker-row={isMode ? "" : undefined}
                    ref={highlighted ? setActiveRow : undefined}
                    data-model-control-index={index}
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={highlighted && showSubmenu}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => {
                      setActive(index);
                      showEntrySubmenu(entry);
                    }}
                    onClick={() => {
                      setActive(index);
                      showEntrySubmenu(entry);
                    }}
                    className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] ${
                      highlighted
                        ? "bg-selection text-content"
                        : "text-content hover:bg-content/5"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      {isMode ? "Mode" : "Model"}
                    </span>
                    <span className="flex min-w-0 max-w-36 items-center gap-1 text-content-muted">
                      {isMode ? (
                        <mode.Icon
                          className="size-3.5 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <HarnessIcon
                          harness={current.harness}
                          className="size-3.5 shrink-0"
                        />
                      )}
                      <span className="min-w-0 truncate">
                        {isMode ? mode.label : current.name}
                      </span>
                    </span>
                    <ChevronRight
                      className="size-3.5 shrink-0 text-content/45"
                      strokeWidth={1.75}
                    />
                  </button>
                );
              }

              const setting = entry.setting;
              const value = settingValue(setting, values);
              const isToggle = setting.kind === "toggle";
              return (
                <button
                  key={setting.id}
                  ref={highlighted ? setActiveRow : undefined}
                  data-model-control-index={index}
                  type="button"
                  role={isToggle ? "menuitemcheckbox" : "menuitem"}
                  aria-checked={isToggle ? value === "true" : undefined}
                  aria-haspopup={isToggle ? undefined : "menu"}
                  aria-expanded={
                    !isToggle && highlighted ? showSubmenu : undefined
                  }
                  title={setting.description}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => {
                    setActive(index);
                    showEntrySubmenu(entry);
                  }}
                  onClick={() => {
                    if (isToggle) {
                      setSetting(setting, value === "true" ? "false" : "true");
                    } else {
                      showEntrySubmenu(entry);
                    }
                  }}
                  className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] ${
                    highlighted
                      ? "bg-selection text-content"
                      : "text-content hover:bg-content/5"
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    {settingLabel(setting)}
                  </span>
                  {isToggle ? (
                    <span
                      aria-hidden="true"
                      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                        value === "true" ? "bg-content/35" : "bg-content/15"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 size-4 rounded-full bg-content shadow-sm transition-transform ${
                          value === "true"
                            ? "translate-x-4.5"
                            : "translate-x-0.5"
                        }`}
                      />
                    </span>
                  ) : (
                    <>
                      <span className="min-w-0 max-w-28 truncate text-content-muted">
                        {settingValueLabel(setting, values)}
                      </span>
                      <ChevronRight
                        className="size-3.5 shrink-0 text-content/45"
                        strokeWidth={1.75}
                      />
                    </>
                  )}
                </button>
              );
            })}
            {sliderEffort ? (
              <div className="mt-1 border-t border-stroke pt-1">
                <EffortSliderCard
                  setting={sliderEffort}
                  values={values}
                  onSettingsChange={onSettingsChange}
                />
              </div>
            ) : null}
          </Popover>

          {showSubmenu && submenu.kind === "setting" ? (
            <Popover
              key={submenu.setting.id}
              anchor={activeRow}
              tabAnchor={button}
              side="right"
              gap={SUBMENU_OVERLAP}
              width={SETTING_MENU_WIDTH}
              layer={LAYER.submenu}
              role="menu"
              aria-label={settingLabel(submenu.setting)}
              aria-activedescendant={
                settingOptions.length > 0
                  ? `${submenuId}-${activeSettingIndex}`
                  : undefined
              }
              tabIndex={-1}
              autoFocus
              onDismiss={(reason) => {
                if (reason === "tab") dismiss(false);
                else setSubmenu(null);
              }}
              onKeyDown={onMenuKey}
              onMouseEnter={() => setSubmenu(submenu)}
              data-model-picker
              rounded="rounded-2xl" className="compact-popover__content"
            >
              {settingOptions.map((option, index) => {
                const selected =
                  option.value === settingValue(submenu.setting, values);
                const highlighted = index === activeSettingIndex;
                const tileTone = effortTileTone(submenu.setting, option.value);
                const description =
                  "description" in option ? option.description : undefined;
                return (
                  <button
                    key={option.value}
                    id={`${submenuId}-${index}`}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    aria-description={description || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveSetting(index)}
                    onClick={() => pickSetting(submenu.setting, option.value)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] ${
                      description ? "min-h-8 py-1.5" : "h-8"
                    } ${
                      highlighted
                        ? "bg-selection text-content"
                        : "text-content hover:bg-content/5"
                    } ${tileTone ? "codex-effort-option" : ""}`}
                    data-effort-tone={tileTone}
                  >
                    {tileTone ? <EffortTileShimmer /> : null}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{option.label}</span>
                      {description ? (
                        <span className="text-[11px] leading-snug text-content-muted">
                          {description}
                        </span>
                      ) : null}
                    </span>
                    {selected ? (
                      <Check
                        className="size-3.5 shrink-0 text-content/50"
                        strokeWidth={2}
                      />
                    ) : null}
                  </button>
                );
              })}
            </Popover>
          ) : null}

          {showSubmenu && submenu.kind === "modes" && modes ? (
            <ModeFlyout
              {...modes}
              onChange={changeMode}
              anchor={activeRow}
              tabAnchor={button}
              onDismiss={(reason) => {
                if (reason === "tab") dismiss(false);
                else setSubmenu(null);
              }}
            />
          ) : null}

          {showSubmenu && submenu.kind === "models" ? (
            <ModelFlyout
              anchor={activeRow}
              autoFocusSearch
              onDismiss={() => setSubmenu(null)}
              harnesses={pickerHarnesses}
              tab={visibleTab}
              models={visibleModels}
              currentId={current.id}
              active={activeModel}
              query={query}
              favorites={favorites}
              searchRef={search}
              onQuery={setQuery}
              onSelectTab={selectTab}
              onActive={setActiveModel}
              onPick={(item) => pickModel(item, keepsOpenFor(item))}
              onToggleFavorite={toggleFavorite}
            />
          ) : null}
        </>
      ) : null}

      {recentMenu ? (
        <Popover
          anchor={button}
          side={side}
          width={MENU_WIDTH}
          autoFocus
          onDismiss={() => setRecentMenu(null)}
          role="menu"
          aria-label="Recently used models"
          aria-activedescendant={`${recentMenuId}-${recentActive}`}
          tabIndex={-1}
          onContextMenu={(event) => event.preventDefault()}
          data-model-picker
          rounded="rounded-2xl" className="compact-popover__content"
        >
          {recentMenu.models.map((item, index) => {
            const selected = item.id === current.id;
            const highlighted = index === recentActive;
            const disabled = !source.available(item.harness);
            return (
              <button
                key={item.id}
                id={`${recentMenuId}-${index}`}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                disabled={disabled}
                title={
                  disabled ? harnessUnavailableHint(item.harness) : undefined
                }
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setRecentActive(index)}
                onClick={() => pickModel(item)}
                className={`flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left disabled:cursor-not-allowed ${
                  disabled
                    ? "text-content-muted"
                    : highlighted
                      ? "bg-selection text-content"
                      : "text-content hover:bg-content/5"
                }`}
              >
                <HarnessIcon
                  harness={item.harness}
                  className="size-4 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] leading-4">
                    {item.name}
                  </span>
                  <span className="block truncate text-[11px] leading-4 text-content-muted">
                    {HARNESS_TITLE[item.harness]}
                    {item.provider ? ` · ${item.provider.name}` : ""}
                  </span>
                </span>
                {selected ? (
                  <Check
                    className="size-3.5 shrink-0 text-content/55"
                    strokeWidth={2}
                  />
                ) : null}
              </button>
            );
          })}
        </Popover>
      ) : null}
    </>
  );
}

export function ModelControlPills({
  harness,
  model,
  values,
  variant = "pill",
  labelClassName,
  accountId,
  project,
  onSettingsChange,
  onClose,
}: Pick<
  Props,
  | "harness"
  | "model"
  | "values"
  | "variant"
  | "labelClassName"
  | "accountId"
  | "project"
  | "onSettingsChange"
  | "onClose"
>) {
  const catalogVersion = useSyncExternalStore(
    subscribeModels,
    getModelSnapshot,
    getModelSnapshot,
  );
  void catalogVersion;
  const [accountsVersion, setAccountsVersion] = useState(0);
  useEffect(
    () => subscribeProviderAccounts(() => setAccountsVersion((v) => v + 1)),
    [],
  );
  void accountsVersion;
  const source = useModelSource();
  const catalogAccount =
    source.id == null && harness === "codex"
      ? (accountId ?? selectedProviderAccountId("codex", project))
      : undefined;
  const accountScoped = catalogAccount != null && catalogAccount !== "default";
  useEffect(() => {
    if (accountScoped && !hasLiveCatalog("codex", catalogAccount)) {
      void refreshCodexCatalog(catalogAccount);
    }
  }, [accountScoped, catalogAccount]);
  const current = accountScoped
    ? resolveModel(harness, model, catalogAccount)
    : source.resolve(harness, model);
  const pills = pillSettings(current);
  const effort = pills.find(
    (setting) => setting.kind === "select" && isEffortSetting(setting),
  );
  const groupedSettings = effort
    ? pills.filter(
        (setting) => setting.id === "fast" || setting.id === "serviceTier",
      )
    : [];
  if (pills.length === 0) return null;
  return (
    <>
      {pills.map((setting) => {
        if (groupedSettings.some((grouped) => grouped.id === setting.id)) {
          return null;
        }
        return setting.kind === "toggle" ? (
          <TogglePill
            key={setting.id}
            setting={setting}
            values={values}
            variant={variant}
            onSettingsChange={onSettingsChange}
          />
        ) : (
          <SelectPill
            key={setting.id}
            setting={setting}
            values={values}
            variant={variant}
            labelClassName={labelClassName}
            onSettingsChange={onSettingsChange}
            onClose={onClose}
            additionalSettings={
              setting.id === effort?.id ? groupedSettings : undefined
            }
          />
        );
      })}
    </>
  );
}

/** Trigger classes for a text-only control: a label that brightens on hover. */
function textControlClass(open: boolean, extra = ""): string {
  return `flex h-6 min-w-0 items-center rounded-md px-1.5 text-[12px] transition-colors ${extra} ${
    open
      ? "bg-content/8 text-content"
      : "text-content-muted hover:bg-content/8 hover:text-content"
  }`;
}

/** Trigger classes for a setting control in each look. */
function controlClass(variant: Variant, open = false): string {
  if (variant === "text") return textControlClass(open, "max-w-28 gap-1.5");
  if (variant === "ghost") {
    return `flex h-7 min-w-0 max-w-28 items-center gap-1.5 rounded-full px-2 text-[12px] transition-colors ${
      open
        ? "bg-content/[.08] text-content"
        : "text-content/65 hover:bg-content/[.06] hover:text-content"
    }`;
  }
  return variant === "plain"
    ? `-mx-1.5 flex h-7 min-w-0 max-w-full items-center gap-2 rounded-md px-1.5 text-[12px] text-content/85 ${
        open ? "bg-content/8" : "hover:bg-content/6"
      }`
    : `flex h-6 max-w-28 items-center gap-1 rounded-md border border-content/15 bg-content/[.045] px-1.5 hover:bg-content/[.075] ${
        open ? "bg-content/[.075] text-content" : "text-content"
      }`;
}

/**
 * Each model setting as its own labelled row, for property lists like a
 * details panel. `row` lays out one label and its control.
 */
export function ModelSettingRows({
  harness,
  model,
  values,
  side = "top",
  accountId,
  project,
  onSettingsChange,
  row,
}: Pick<
  Props,
  | "harness"
  | "model"
  | "values"
  | "side"
  | "accountId"
  | "project"
  | "onSettingsChange"
> & {
  row: (setting: {
    id: string;
    label: string;
    control: ReactNode;
  }) => ReactNode;
}) {
  const catalogVersion = useSyncExternalStore(
    subscribeModels,
    getModelSnapshot,
    getModelSnapshot,
  );
  void catalogVersion;
  const [accountsVersion, setAccountsVersion] = useState(0);
  useEffect(
    () => subscribeProviderAccounts(() => setAccountsVersion((v) => v + 1)),
    [],
  );
  void accountsVersion;
  const source = useModelSource();
  const catalogAccount =
    source.id == null && harness === "codex"
      ? (accountId ?? selectedProviderAccountId("codex", project))
      : undefined;
  const current =
    catalogAccount != null && catalogAccount !== "default"
      ? resolveModel(harness, model, catalogAccount)
      : source.resolve(harness, model);
  return (
    <>
      {pillSettings(current).map((setting) => (
        <Fragment key={setting.id}>
          {row({
            id: setting.id,
            label: settingLabel(setting),
            control:
              setting.kind === "toggle" ? (
                <TogglePill
                  setting={setting}
                  values={values}
                  variant="plain"
                  onSettingsChange={onSettingsChange}
                />
              ) : (
                <SelectPill
                  setting={setting}
                  values={values}
                  variant="plain"
                  side={side}
                  onSettingsChange={onSettingsChange}
                />
              ),
          })}
        </Fragment>
      ))}
    </>
  );
}

function TogglePill({
  setting,
  values,
  variant = "pill",
  onSettingsChange,
}: {
  setting: ModelSetting;
  values: Record<string, string>;
  variant?: Variant;
  onSettingsChange: (settings: Record<string, string>) => void;
}) {
  const on = settingValue(setting, values) === "true";
  const toggle = () =>
    onSettingsChange({ ...values, [setting.id]: on ? "false" : "true" });
  if (variant === "plain") {
    // A compact switch, short enough to keep its row the height of the rest.
    return (
      <button
        type="button"
        role="switch"
        aria-label={setting.label}
        aria-checked={on}
        title={`${setting.label}: ${on ? "On" : "Off"}`}
        data-model-control
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
          on ? "bg-accent" : "bg-content/20"
        }`}
      >
        <span
          className={`absolute top-0.5 size-3 rounded-full bg-white transition-[left] ${
            on ? "left-3.5" : "left-0.5"
          }`}
        />
      </button>
    );
  }
  return (
    <button
      type="button"
      title={`${setting.label}: ${on ? "On" : "Off"}`}
      aria-label={`${setting.label}: ${on ? "On" : "Off"}`}
      aria-pressed={on}
      data-model-control
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
      className={controlClass(variant)}
    >
      <span
        className={`min-w-0 truncate ${variant === "pill" ? "text-[11px]" : ""} ${
          on ? "" : "text-content-muted"
        }`}
      >
        {setting.label}
      </span>
    </button>
  );
}

function SelectPill({
  setting,
  values,
  variant = "pill",
  side = "top",
  labelClassName = "",
  onSettingsChange,
  onClose,
  additionalSettings,
}: {
  setting: ModelSetting;
  values: Record<string, string>;
  variant?: Variant;
  side?: "top" | "bottom";
  /** Applies only beside an icon, so a hidden label never leaves a blank. */
  labelClassName?: string;
  onSettingsChange: (settings: Record<string, string>) => void;
  onClose?: () => void;
  additionalSettings?: ModelSetting[];
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const value = settingValue(setting, values);
  const valueLabel = settingValueLabel(setting, values);
  const label = settingLabel(setting);
  const iconic = isEffortSetting(setting) || setting.id === "serviceTier";
  const menuSettings = [setting, ...(additionalSettings ?? [])];
  const grouped = menuSettings.length > 1;
  const menuOptions = menuSettings.flatMap((menuSetting) =>
    settingMenuOptions(menuSetting).map((option) => ({
      setting: menuSetting,
      option,
    })),
  );
  const activeIndex = Math.min(active, Math.max(0, menuOptions.length - 1));
  const menuLabels = menuSettings.map(settingLabel);
  const menuLabel =
    menuLabels.length < 3
      ? menuLabels.join(" and ")
      : `${menuLabels.slice(0, -1).join(", ")}, and ${menuLabels[menuLabels.length - 1]}`;
  const dismiss = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) onClose?.();
  };
  const openPicker = () => {
    const selectedIndex = menuOptions.findIndex(
      (item) => item.setting.id === setting.id && item.option.value === value,
    );
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };
  const pick = (pickedSetting: ModelSetting, optionValue: string) => {
    onSettingsChange(
      pickedSetting.id === "serviceTier"
        ? buildNextCodexSettings(values, { serviceTier: optionValue })
        : { ...values, [pickedSetting.id]: optionValue },
    );
    dismiss(true);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        title={`${label}: ${valueLabel}`}
        aria-label={`${label}: ${valueLabel}`}
        aria-expanded={open}
        aria-haspopup="menu"
        data-model-control
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (open ? dismiss(true) : openPicker())}
        className={controlClass(variant, open)}
      >
        {isEffortSetting(setting) ? (
          <Gauge className="size-3.5 shrink-0" strokeWidth={1.75} />
        ) : setting.id === "serviceTier" ? (
          value === "ultrafast" ? (
            <UltrafastBadge />
          ) : (
            <Zap className="size-3.5 shrink-0" strokeWidth={1.75} />
          )
        ) : null}
        <span
          className={`min-w-0 truncate ${variant === "pill" ? "text-[11px]" : ""} ${iconic ? labelClassName : ""}`}
        >
          {valueLabel}
        </span>
        {variant === "text" ? null : (
          <ChevronDown
            className={`size-3 shrink-0 text-content/50 ${open ? "rotate-180" : ""}`}
            strokeWidth={1.75}
          />
        )}
      </button>

      {open ? (
        <Popover
          anchor={button}
          side={side}
          width={SETTING_MENU_WIDTH}
          autoFocus
          onDismiss={(reason) => dismiss(reason === "escape")}
          role="menu"
          aria-label={menuLabel}
          aria-activedescendant={
            menuOptions.length > 0 ? `${menuId}-${activeIndex}` : undefined
          }
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (menuOptions.length === 0) return;
              const direction = event.key === "ArrowDown" ? 1 : -1;
              setActive(
                (activeIndex + direction + menuOptions.length) %
                  menuOptions.length,
              );
              return;
            }
            if (event.key === "Home" || event.key === "End") {
              event.preventDefault();
              if (menuOptions.length === 0) return;
              setActive(event.key === "Home" ? 0 : menuOptions.length - 1);
              return;
            }
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            const item = menuOptions[activeIndex];
            if (item) pick(item.setting, item.option.value);
          }}
          data-model-control
          rounded="rounded-2xl" className="compact-popover__content"
        >
          {menuSettings.map((menuSetting, groupIndex) => (
            <Fragment key={menuSetting.id}>
              {groupIndex > 0 ? (
                <div role="separator" className="my-1 h-px bg-content/10" />
              ) : null}
              <div
                role={grouped ? "group" : undefined}
                aria-label={grouped ? settingLabel(menuSetting) : undefined}
              >
                {grouped ? (
                  <div className="px-2.5 pb-1 pt-1 text-[10px] font-medium uppercase tracking-wide text-content-muted">
                    {settingLabel(menuSetting)}
                  </div>
                ) : null}
                {settingMenuOptions(menuSetting).map((option) => {
                  const index = menuOptions.findIndex(
                    (item) =>
                      item.setting.id === menuSetting.id &&
                      item.option.value === option.value,
                  );
                  const selected =
                    option.value === settingValue(menuSetting, values);
                  const highlighted = index === activeIndex;
                  const tileTone = effortTileTone(menuSetting, option.value);
                  const description =
                    "description" in option ? option.description : undefined;
                  return (
                    <button
                      key={option.value}
                      id={`${menuId}-${index}`}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      aria-description={description || undefined}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => pick(menuSetting, option.value)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] text-content ${
                        description ? "min-h-8 py-1.5" : "h-8"
                      } ${
                        highlighted ? "bg-selection" : "hover:bg-content/5"
                      } ${tileTone ? "codex-effort-option" : ""}`}
                      data-effort-tone={tileTone}
                    >
                      {tileTone ? <EffortTileShimmer /> : null}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{option.label}</span>
                        {description ? (
                          <span className="text-[11px] leading-snug text-content-muted">
                            {description}
                          </span>
                        ) : null}
                      </span>
                      {selected ? (
                        <Check
                          className="size-3.5 shrink-0 text-content/50"
                          strokeWidth={2}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </Fragment>
          ))}
        </Popover>
      ) : null}
    </>
  );
}

function ModeFlyout({
  choices,
  value,
  onChange,
  anchor,
  tabAnchor,
  onDismiss,
}: ModePickerProps & {
  anchor: HTMLButtonElement;
  tabAnchor: React.RefObject<HTMLButtonElement | null>;
  onDismiss: (reason: PopoverDismissReason) => void;
}) {
  const id = useId();
  const [active, setActive] = useState(() =>
    Math.max(0, choices.indexOf(value)),
  );
  return (
    <Popover
      anchor={anchor}
      tabAnchor={tabAnchor}
      side="right"
      gap={SUBMENU_OVERLAP}
      width={MODEL_MENU_WIDTH}
      layer={LAYER.submenu}
      role="menu"
      aria-label="Modes"
      aria-activedescendant={`${id}-${active}`}
      tabIndex={-1}
      autoFocus
      onDismiss={onDismiss}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowDown":
          case "ArrowUp": {
            const direction = event.key === "ArrowDown" ? 1 : -1;
            event.preventDefault();
            setActive(
              (index) => (index + direction + choices.length) % choices.length,
            );
            break;
          }
          case "Home":
          case "End":
            event.preventDefault();
            setActive(event.key === "Home" ? 0 : choices.length - 1);
            break;
          case "ArrowLeft":
            event.preventDefault();
            onDismiss("escape");
            break;
          case "Enter":
          case " ":
            event.preventDefault();
            if (choices[active]) onChange(choices[active]);
            break;
        }
      }}
      data-model-picker
      data-picker-modes
      rounded="rounded-2xl" className="compact-popover__content"
    >
      {choices.map((choice, index) => {
        const { Icon, label, description } = COMPOSER_MODES[choice];
        return (
          <button
            key={choice}
            id={`${id}-${index}`}
            type="button"
            role="menuitemradio"
            aria-checked={choice === value}
            aria-label={label}
            aria-description={description}
            title={description}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => onChange(choice)}
            className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-content ${index === active ? "bg-selection" : "hover:bg-content/5"}`}
          >
            <Icon
              className="size-4 shrink-0 text-content/60"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {choice === value ? (
              <Check
                className="size-3.5 shrink-0 text-content/50"
                aria-hidden="true"
              />
            ) : null}
          </button>
        );
      })}
    </Popover>
  );
}

function ModelFlyout({
  anchor,
  side = "right",
  autoFocusSearch = false,
  onDismiss,
  harnesses,
  tab,
  models,
  currentId,
  active,
  query,
  favorites,
  searchRef,
  onQuery,
  onSelectTab,
  onActive,
  onPick,
  onToggleFavorite,
}: {
  anchor: HTMLButtonElement | { current: HTMLButtonElement | null };
  side?: "right" | "top" | "bottom";
  autoFocusSearch?: boolean;
  onDismiss?: (reason: PopoverDismissReason) => void;
  harnesses: HarnessId[];
  tab: ModelPickerTab;
  models: AgentModel[];
  currentId: string;
  active: number;
  query: string;
  favorites: string[];
  searchRef: React.RefObject<HTMLInputElement | null>;
  onQuery: (query: string) => void;
  onSelectTab: (tab: ModelPickerTab) => void;
  onActive: (index: number) => void;
  onPick: (model: AgentModel) => void;
  onToggleFavorite: (id: string) => void;
}) {
  const source = useModelSource();
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const activeRef = useRef<HTMLButtonElement>(null);
  const groups = modelGroups(tab, models);
  const missing =
    source.probed() && tab !== "favorites" && !source.available(tab);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // The popover frame starts hidden until its layout effect measures the
  // anchor, and browsers silently drop focus() on a hidden element. React's
  // autoFocus fires during that first commit, so defer one frame to focus
  // once the flyout is on screen.
  useEffect(() => {
    if (!autoFocusSearch) return;
    const frame = requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocusSearch, searchRef]);

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      onActive(Math.min(models.length - 1, active + 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      onActive(Math.max(0, active - 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const item = models[active];
      if (item) onPick(item);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.stopPropagation();
    }
  };

  return (
    <Popover
      anchor={anchor}
      side={side}
      gap={side === "right" ? SUBMENU_OVERLAP : undefined}
      width={MODEL_MENU_WIDTH}
      minHeight={MODEL_MENU_FRAME_HEIGHT}
      maxHeight={MODEL_MENU_FRAME_HEIGHT}
      layer={LAYER.submenu}
      role="dialog"
      aria-label="Models"
      onDismiss={onDismiss}
      onKeyDown={(event) => {
        // Keyboard nav once focus leaves the search field (which stops its
        // own keys). Scoped to the list so provider tabs keep their buttons.
        if (
          !(event.target instanceof Element) ||
          !event.target.closest('[role="listbox"]')
        ) {
          return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          onActive(
            Math.min(models.length - 1, Math.max(0, active + direction)),
          );
          return;
        }
        if (event.key !== "Enter" && event.key !== " ") return;
        // Favorite toggles keep native activation; model rows activate the
        // highlighted option so activation never fires on a stale focused row.
        if (
          event.target instanceof HTMLButtonElement &&
          event.target.getAttribute("role") !== "option"
        ) {
          return;
        }
        event.preventDefault();
        const item = models[active];
        if (item) onPick(item);
      }}
      data-model-picker
      // Popover caps the height to the viewport; a fixed max here would
      // clip the bottom rows (and tabs) out of reach on short or zoomed windows.
      style={{ height: MODEL_MENU_HEIGHT }}
      className="flex min-h-0 overflow-hidden font-sans"
    >
      <nav
        role="tablist"
        aria-label="Providers"
        aria-orientation="vertical"
        className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-none border-r border-stroke p-1.5"
      >
        <ProviderTabButton
          title="Favorites"
          selected={tab === "favorites"}
          onSelect={() => onSelectTab("favorites")}
        >
          <Star
            className="size-4"
            strokeWidth={1.75}
            fill={tab === "favorites" ? "currentColor" : "none"}
          />
        </ProviderTabButton>
        {harnesses.map((harness) => (
          <ProviderTabButton
            key={harness}
            title={HARNESS_TITLE[harness]}
            tooltip={capabilitySummaryText(harness, HARNESS_TITLE[harness])}
            selected={tab === harness}
            unavailable={source.probed() && !source.available(harness)}
            hint={harnessUnavailableHint(harness)}
            onSelect={() => onSelectTab(harness)}
          >
            <HarnessIcon harness={harness} className="size-4" />
          </ProviderTabButton>
        ))}
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {tab === "favorites" ? null : (
          <p
            data-provider-capabilities
            className="m-0 shrink-0 border-b border-stroke px-3 py-1.5 text-[11px] leading-4 text-content-muted"
          >
            {capabilitySummary(tab).bare
              ? `${HARNESS_TITLE[tab]} supports conversations only`
              : `${HARNESS_TITLE[tab]} supports ${capabilitySummary(tab).labels.join(", ")}`}
          </p>
        )}
        <label className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-2.5 text-content-muted">
          <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
          <input
            ref={searchRef}
            type="text"
            value={query}
            placeholder="Search models"
            aria-label="Search models"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={onSearchKey}
          />
        </label>

        <div
          ref={lockOverscroll}
          role="listbox"
          aria-label="Models"
          className="min-h-0 flex-1 overflow-y-auto overscroll-none p-1"
        >
          {missing ? (
            <div
              role="status"
              className="mx-1 mb-1 rounded-md border border-stroke bg-content/5 px-2.5 py-2 text-[11px] leading-4 text-content-muted"
            >
              <p>{harnessUnavailableHint(tab)}</p>
              <button
                type="button"
                onClick={() => source.refresh([tab], { force: true })}
                className="mt-1 rounded px-1.5 py-0.5 font-medium text-content/75 hover:bg-content/10 hover:text-content"
              >
                Refresh
              </button>
            </div>
          ) : null}
          {models.length === 0 ? (
            missing ? null : (
              <div className="px-2 py-3 text-[12px] text-content-muted">
                {tab === "favorites" && !query.trim()
                  ? "No favorite models"
                  : tab === "codex" && !query.trim()
                    ? "Loading Codex models…"
                    : "No matching models"}
              </div>
            )
          ) : (
            groups.map((group) => (
              <div
                key={group.id}
                role={group.name ? "group" : undefined}
                aria-label={group.name}
              >
                {group.name ? (
                  <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-content-muted">
                    {group.name}
                  </div>
                ) : null}
                {group.models.map(({ item, index }) => {
                  const selected = item.id === currentId;
                  const highlighted = index === active;
                  const favorited = favorites.includes(item.id);
                  const disabled = !source.available(item.harness);
                  // Favorites mix harnesses, so every row names its source.
                  // Provider first (OpenCode Go vs OpenCode), else harness.
                  const provenance =
                    item.provider?.name ?? HARNESS_TITLE[item.harness];
                  return (
                    <div
                      key={item.id}
                      className={`group flex h-8 items-center rounded-lg px-1 ${
                        disabled
                          ? "text-content-muted"
                          : highlighted
                            ? "bg-selection text-content"
                            : "text-content hover:bg-content/5"
                      }`}
                      onMouseEnter={() => onActive(index)}
                    >
                      <button
                        ref={highlighted ? activeRef : undefined}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        aria-label={`${item.name}, ${provenance}`}
                        disabled={disabled}
                        title={
                          disabled
                            ? harnessUnavailableHint(item.harness)
                            : undefined
                        }
                        onMouseDown={(event) => event.preventDefault()}
                        onFocus={() => onActive(index)}
                        onClick={() => onPick(item)}
                        className="flex min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-[13px] disabled:cursor-not-allowed"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {item.name}
                        </span>
                      </button>
                      {tab === "favorites" ? (
                        <span className="max-w-24 shrink-0 truncate text-[10px] text-content-muted">
                          {provenance}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        title={
                          favorited
                            ? "Remove from favorites"
                            : "Add to favorites"
                        }
                        aria-label={
                          favorited
                            ? "Remove from favorites"
                            : "Add to favorites"
                        }
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleFavorite(item.id);
                        }}
                        className={`grid size-6 shrink-0 place-items-center rounded-md transition-opacity ${
                          favorited
                            ? "text-content/60"
                            : "text-content/35 opacity-0 group-hover:opacity-100 focus:opacity-100"
                        }`}
                      >
                        <Star
                          className="size-3.5"
                          strokeWidth={1.75}
                          fill={favorited ? "currentColor" : "none"}
                        />
                      </button>
                      {selected ? (
                        <span
                          aria-hidden="true"
                          className="grid size-6 shrink-0 place-items-center"
                        >
                          <Check
                            className="size-3.5 text-content/55"
                            strokeWidth={2}
                          />
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </Popover>
  );
}

function ProviderTabButton({
  title,
  tooltip,
  selected,
  unavailable = false,
  hint,
  onSelect,
  children,
}: {
  title: string;
  tooltip?: string;
  selected: boolean;
  unavailable?: boolean;
  hint?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  const label = unavailable ? `${title}, unavailable` : title;
  return (
    <button
      type="button"
      role="tab"
      title={unavailable ? (hint ?? label) : (tooltip ?? title)}
      aria-label={label}
      aria-selected={selected}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={selected ? undefined : onSelect}
      onClick={onSelect}
      className={`grid size-8 shrink-0 place-items-center rounded-md ${
        selected
          ? "bg-selection-strong text-content"
          : unavailable
            ? "text-content-muted hover:bg-content/5 hover:text-content/80"
            : "text-content-muted hover:bg-content/8 hover:text-content"
      }`}
    >
      <span className="shrink-0">{children}</span>
    </button>
  );
}
