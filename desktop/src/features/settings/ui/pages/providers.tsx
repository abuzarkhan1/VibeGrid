// FILE: pages/providers.tsx
// Purpose: One Settings page, split out of SettingsView so the shell owns the
//          navigation, the header and search, and each page owns its own rows.
// Layer: Settings UI
// Exports: ProvidersPage

import { Globe } from "../../../../shared/ui/icons";
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Segmented } from "../../../../shared/ui/Segmented";
import {
  getHarnessAvailabilitySnapshot,
  probeHarnessAvailability,
  subscribeHarnessAvailability,
} from "../../../../integrations/harness/core/availability";
import { enforceHarnessIdleLimit } from "../../../../integrations/harness/core/registry";
import {
  defaultModelId,
  firstEnabledHarness,
  getModelSnapshot,
  loadDefaultModels,
  loadHiddenPickerProviders,
  loadLastModelChoice,
  saveDefaultModel,
  saveLastModelChoice,
  savePickerProviderVisible,
  subscribeModels,
} from "../../../sessions/model/models";
import { pathKey, projectKey, projectName } from "../../../../shared/lib/paths";
import {
  looksLikeProject,
  type RecentProject,
} from "../../../projects/model/recents";
import { HARNESSES, type HarnessId } from "../../../sessions/model/session";
import {
  loadProjectProviderSettings,
  projectProvidersRevision,
  setProjectDefaultModel,
  setProjectDefaultProvider,
  setProjectProviderHidden,
  subscribeProjectProviders,
} from "../../../sessions/model/projectProviders";
import {
  KEEP_AWAKE_MODES,
  loadKeepAwake,
  saveKeepAwake,
  type KeepAwakeMode,
} from "../../model/keepAwake";
import {
  loadKeepResponsive,
  saveKeepResponsive,
} from "../../model/keepResponsive";
import {
  loadClaudeArtifacts,
  saveClaudeArtifacts,
} from "../../../providers/model/claudeArtifacts";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  resolveTabGroupColor,
  resolveTabGroupLogo,
} from "../../../workspace/model/tabGroups";
import { useTabGroupLogos } from "../../../projects/hooks/useTabGroupLogos";
import { ProjectLogoIcon } from "../../../projects/ui/ProjectLogoIcon";
import { ProjectDot } from "../../../projects/ui/ProjectDot";
import {
  loadClaudeHooks,
  loadIdleAgentLimit,
  saveClaudeHooks,
  saveIdleAgentLimit,
  IDLE_AGENT_LIMITS,
  type IdleAgentLimit,
} from "../../model/settings";
import { Group, Row, Toggle } from "../settingsPrimitives";
import { Select } from "../settingsSelect";
import { KEEP_AWAKE_LABELS, ProviderRow } from "./providers/providerRow";

const GLOBAL_PROVIDER_SCOPE = "global";

export function ProvidersPage({
  cwd,
  recents,
}: {
  cwd?: string;
  recents?: RecentProject[];
}) {
  useSyncExternalStore(subscribeModels, getModelSnapshot, getModelSnapshot);
  useSyncExternalStore(
    subscribeHarnessAvailability,
    getHarnessAvailabilitySnapshot,
    getHarnessAvailabilitySnapshot,
  );
  const providersRevision = useSyncExternalStore(
    subscribeProjectProviders,
    projectProvidersRevision,
    projectProvidersRevision,
  );
  void providersRevision;
  const [choice, setChoice] = useState(loadLastModelChoice);
  const [defaultModels, setDefaultModels] = useState(loadDefaultModels);
  const [claudeHooks, setClaudeHooks] = useState(loadClaudeHooks);
  const [claudeArtifacts, setClaudeArtifacts] = useState(loadClaudeArtifacts);
  const [idleAgentLimit, setIdleAgentLimit] =
    useState<IdleAgentLimit>(loadIdleAgentLimit);
  const [keepAwake, setKeepAwake] = useState<KeepAwakeMode>(loadKeepAwake);
  const [keepResponsive, setKeepResponsive] = useState(loadKeepResponsive);
  const [scope, setScope] = useState<string>(GLOBAL_PROVIDER_SCOPE);
  const [hiddenGlobally, setHiddenGlobally] = useState(
    loadHiddenPickerProviders,
  );

  const scopeOptions = useMemo(() => {
    const options: { value: string; label: string; icon?: ReactNode }[] = [
      {
        value: GLOBAL_PROVIDER_SCOPE,
        label: "Global",
        icon: (
          <Globe
            className="size-3.5 shrink-0 text-content/60"
            strokeWidth={1.75}
          />
        ),
      },
    ];
    const seen = new Set<string>();
    for (const path of [cwd, ...(recents ?? []).map((entry) => entry.path)]) {
      if (!path || !looksLikeProject(path)) continue;
      const key = pathKey(path);
      if (seen.has(key)) continue;
      seen.add(key);
      options.push({
        value: path,
        label: projectName(path),
        icon: <ProjectScopeIcon path={path} />,
      });
    }
    return options;
  }, [cwd, recents]);

  const project = scope === GLOBAL_PROVIDER_SCOPE ? null : scope;
  const projectSettings = project ? loadProjectProviderSettings(project) : {};
  // A project without overrides inherits the global default provider, the same
  // way `defaultSessionChoice` resolves it for new conversations.
  const effectiveDefaultHarness = project
    ? firstEnabledHarness(
        project,
        projectSettings.defaultHarness ?? choice?.harness ?? "cursor",
      )
    : (choice?.harness ?? null);

  useEffect(() => {
    void probeHarnessAvailability();
  }, []);

  useEffect(() => {
    if (!scopeOptions.some((option) => option.value === scope)) {
      setScope(GLOBAL_PROVIDER_SCOPE);
    }
  }, [scope, scopeOptions]);

  const onClaudeHooks = (next: boolean) => {
    saveClaudeHooks(next);
    setClaudeHooks(next);
  };

  const onClaudeArtifacts = (next: boolean) => {
    saveClaudeArtifacts(next);
    setClaudeArtifacts(next);
  };

  const onIdleAgentLimit = (next: string) => {
    const limit = Number(next) as IdleAgentLimit;
    saveIdleAgentLimit(limit);
    setIdleAgentLimit(limit);
    // A lower limit takes effect now, not at the next finished turn.
    enforceHarnessIdleLimit();
  };

  const onKeepAwake = (next: string) => {
    const mode = next as KeepAwakeMode;
    saveKeepAwake(mode);
    setKeepAwake(mode);
  };

  const onKeepResponsive = (next: boolean) => {
    saveKeepResponsive(next);
    setKeepResponsive(next);
  };

  const onModelChange = (harness: HarnessId, model: string) => {
    if (project) {
      setProjectDefaultModel(project, harness, model);
      return;
    }
    saveDefaultModel(harness, model);
    setDefaultModels((prev) => ({ ...prev, [harness]: model }));
    if (choice?.harness === harness) {
      saveLastModelChoice(harness, model);
      setChoice({ harness, model });
    }
  };

  const onDefault = (harness: HarnessId, model: string) => {
    if (project) {
      setProjectDefaultProvider(project, harness, model);
      return;
    }
    saveLastModelChoice(harness, model);
    setDefaultModels((prev) => ({ ...prev, [harness]: model }));
    setChoice({ harness, model });
  };

  const onPickerVisible = (harness: HarnessId, visible: boolean) => {
    if (project) {
      setProjectProviderHidden(project, harness, !visible);
      return;
    }
    savePickerProviderVisible(harness, visible);
    setHiddenGlobally((prev) =>
      visible
        ? prev.filter((id) => id !== harness)
        : [...new Set([...prev, harness])],
    );
  };

  return (
    <>
      <p
        data-accounts-moved
        className="mb-4 rounded-xl border border-stroke/60 bg-content/[.03] px-4 py-3 text-[12px] leading-relaxed text-content-muted"
      >
        Provider accounts — signing in, labels and command aliases — live on
        their own Accounts page.
      </p>

      <Group
        id="agent-clis"
        title="Agent CLIs"
        action={
          <Select
            label="Provider defaults scope"
            value={scope}
            options={scopeOptions}
            onChange={setScope}
          />
        }
        description={
          project
            ? `Defaults apply to ${projectName(project)}. CLI paths are global.`
            : "CLI paths apply to every project. Installed providers can be shown in the model picker."
        }
      >
        {HARNESSES.map((harness) => {
          const inPicker = project
            ? !(projectSettings.hidden ?? []).includes(harness) &&
              !hiddenGlobally.includes(harness)
            : !hiddenGlobally.includes(harness);
          // A globally hidden provider stays out of every project's picker, so
          // the project toggle is shown locked rather than appearing to work.
          const pickerLocked =
            project != null && hiddenGlobally.includes(harness);
          const selectedModel = project
            ? (projectSettings.models?.[harness] ??
              (projectSettings.defaultHarness === harness
                ? projectSettings.defaultModel
                : undefined) ??
              defaultModels[harness] ??
              (choice?.harness === harness
                ? choice.model
                : defaultModelId(harness)))
            : (defaultModels[harness] ??
              (choice?.harness === harness
                ? choice.model
                : defaultModelId(harness)));
          const isDefault = project
            ? effectiveDefaultHarness === harness
            : choice?.harness === harness;
          return (
            <ProviderRow
              key={harness}
              harness={harness}
              selectedModel={selectedModel}
              isDefault={isDefault}
              inPicker={inPicker}
              pickerLocked={pickerLocked}
              onDefault={onDefault}
              onModelChange={onModelChange}
              onPickerVisible={(visible) => onPickerVisible(harness, visible)}
            />
          );
        })}
      </Group>

      <Group title="Advanced">
        <Row
          id="keep-awake"
          label="Keep computer awake"
          description="The display and computer stay awake; the screen can still lock."
        >
          <Segmented
            label="Keep computer awake"
            value={keepAwake}
            options={KEEP_AWAKE_MODES.map((mode) => ({
              value: mode,
              label: KEEP_AWAKE_LABELS[mode],
            }))}
            onChange={onKeepAwake}
          />
        </Row>
        <Row
          id="keep-responsive"
          label="Keep VibeGrid responsive"
          description="Lower the priority of newly started provider processes."
        >
          <Toggle
            label="Keep VibeGrid responsive"
            on={keepResponsive}
            onChange={onKeepResponsive}
          />
        </Row>
        <Row
          id="idle-agents"
          label="Keep idle agents ready"
          description="Keep recent agents running for faster follow-ups. Each may use hundreds of MB of memory."
        >
          <Segmented
            label="Keep idle agents ready"
            value={String(idleAgentLimit)}
            options={IDLE_AGENT_LIMITS.map((limit) => ({
              value: String(limit),
              label: limit === 0 ? "None" : String(limit),
            }))}
            onChange={onIdleAgentLimit}
          />
        </Row>
        <Row
          id="claude-hooks"
          label="Claude Code hooks"
          description="Run hooks from settings.json. Changes apply on the next turn."
        >
          <Toggle
            label="Claude Code hooks"
            on={claudeHooks}
            onChange={onClaudeHooks}
          />
        </Row>
        <Row
          id="claude-artifacts"
          label="Claude Artifacts"
          description="Allow /design and /slides to publish on claude.ai. Requires an eligible Claude plan, Claude Code 2.1.234+, and organization access. Applies to new sessions."
        >
          <Toggle
            label="Claude Artifacts"
            on={claudeArtifacts}
            onChange={onClaudeArtifacts}
          />
        </Row>
      </Group>
    </>
  );
}

/** The icon the project rail shows: custom logo, else the project color dot. */
function ProjectScopeIcon({ path }: { path: string }) {
  const logos = useTabGroupLogos();
  const [colors] = useState(loadTabGroupColors);
  const [customColors] = useState(loadTabGroupCustomColors);
  const key = projectKey(path);
  const name = projectName(path);
  const logoPath = resolveTabGroupLogo(key, logos);
  if (logoPath) {
    return (
      <ProjectLogoIcon
        path={logoPath}
        className="size-4 rounded-sm"
        imageClassName="size-4"
      />
    );
  }
  return (
    <ProjectDot
      color={resolveTabGroupColor(key, colors, customColors, name)}
      className="size-3.5"
    />
  );
}
