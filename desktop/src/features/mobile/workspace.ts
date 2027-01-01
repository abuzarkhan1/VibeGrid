import {
  automationScheduleLabel,
  automationTriggers,
  listAutomationRuns,
  listAutomations,
} from "../automations/model/automations";
import { RATE_LIMIT_PROVIDERS } from "../providers/model/rateLimits";
import { getCachedRateLimits } from "../providers/model/rateLimitsCache";
import type { SessionSummary } from "../sessions/data/sessionStore";
import { sessionCheckpointStatus } from "../sessions/model/checkpoint";
import {
  HARNESSES,
  HARNESS_TITLE,
  sessionWorkCwd,
  type Session,
} from "../sessions/model/session";
import { loadSessionGoal } from "../sessions/model/sessionGoalStore";
import {
  getCachedMcpSettings,
  loadMcpSettings,
} from "../settings/model/mcpSettingsCache";
import { listWorktrees } from "../source-control/model/worktrees";
import { getTeammatesState } from "../teammates/model/teammatesStore";
import { usageQueryTurns, type TurnUsageRow } from "../usage/model/usageApi";
import { listVibes } from "../vibes/model/vibe";
import { listSkills } from "../../platform/tauri/fs";
import { projectName } from "../../shared/lib/paths";
import { mobileProviders } from "./catalog";
import { activityFeed, crewMembers, crewTasks } from "./crew";
import { checkpointId, skillId } from "./sessionActions";
import { MobileFailure, wireId } from "./snapshot";
import { themePalette } from "./theme";

const USAGE_DAYS = 28;
const USAGE_ROWS = 5_000;

export type WorkspaceQuery = {
  kind: string;
  projects: string[];
  sessionId?: string | null;
};

export type WorkspaceSource = {
  sessions: readonly Session[];
  stored: readonly SessionSummary[];
};

export function usageRecords(
  rows: readonly TurnUsageRow[],
  projects: readonly string[],
) {
  const groups = new Map<string, TurnUsageRow[]>();
  for (const row of rows) {
    if (!row.project || !projects.includes(row.project)) continue;
    const key = `${row.project}\n${row.provider}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].slice(0, 400).map((group) => {
    const [first] = group;
    const harness = HARNESSES.find((id) => id === first.provider);
    const known = group.filter((row) => row.usageReported);
    const priced = group.filter((row) => row.reportedCostUsd != null);
    const sum = (read: (row: TurnUsageRow) => number) =>
      known.length > 0
        ? known.reduce((total, row) => total + read(row), 0)
        : null;
    return {
      id: first.provider,
      label: harness ? HARNESS_TITLE[harness] : first.provider,
      projectPath: first.project,
      inputTokens: sum((row) => row.inputTokens),
      outputTokens: sum((row) => row.outputTokens),
      cachedTokens: sum((row) => row.cacheReadTokens),
      costUsd:
        priced.length > 0
          ? priced.reduce((total, row) => total + (row.reportedCostUsd ?? 0), 0)
          : null,
      source: known.length > 0 ? "reported" : "unavailable",
    };
  });
}

function quotas() {
  return RATE_LIMIT_PROVIDERS.flatMap((provider) => {
    const limits = getCachedRateLimits(provider);
    return (
      [
        ["5 hours", limits.session],
        ["Week", limits.weekly],
        ["Month", limits.monthly],
      ] as const
    ).flatMap(([label, window]) =>
      window
        ? [
            {
              provider,
              label,
              usedPercent: window.usedPercent,
              resetsAt: window.resetsAt,
            },
          ]
        : [],
    );
  });
}

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function usage(projects: string[]) {
  const now = Date.now();
  const rows = await usageQueryTurns(
    { from: now - USAGE_DAYS * 86_400_000, to: now },
    USAGE_ROWS,
  );
  return {
    observedAt: now,
    timezone: timezone(),
    complete: rows.length < USAGE_ROWS,
    providers: usageRecords(rows, projects),
    quotas: quotas(),
  };
}

async function skills(projects: string[]) {
  const cwd = projects[0];
  const [found, connected] = await Promise.all([
    listSkills(cwd),
    Promise.resolve(getCachedMcpSettings(cwd) ?? loadMcpSettings(cwd)).catch(
      () => undefined,
    ),
  ]);
  return {
    skills: found.slice(0, 500).map((skill) => ({
      id: skillId(skill.path),
      name: skill.name.slice(0, 200),
      purpose: skill.description.slice(0, 1_000),
      access: skill.scope,
    })),
    servers: (connected?.servers ?? []).slice(0, 200).map((server) => ({
      name: server.name.slice(0, 200),
      status: server.enabled === false ? "off" : server.status.slice(0, 40),
      tools: null,
    })),
  };
}

async function automations(projects: string[]) {
  const entries = (await listAutomations())
    .filter((entry) => projects.includes(entry.cwd))
    .slice(0, 200);
  return {
    observedAt: Date.now(),
    automations: await Promise.all(
      entries.map(async (entry) => {
        const triggers = automationTriggers(entry);
        const runs = await listAutomationRuns(entry.id).catch(() => []);
        return {
          id: wireId(entry.id),
          name: entry.name.slice(0, 200),
          schedule: triggers.some((trigger) => trigger.kind !== "time")
            ? "When an event happens"
            : automationScheduleLabel(entry).slice(0, 200),
          timezone: timezone(),
          nextRunAt: entry.enabled ? entry.nextRunAt : null,
          enabled: entry.enabled,
          projectPath: entry.cwd,
          runs: runs.slice(0, 30).map((run) => ({
            id: wireId(run.id),
            status: run.status,
            at: Math.round(run.startedAt ?? run.createdAt),
            ...(run.sessionId ? { sessionId: run.sessionId } : {}),
          })),
        };
      }),
    ),
  };
}

async function worktrees(projects: string[]) {
  const { worktrees: trees } = await listWorktrees(projects[0]).catch(() => ({
    worktrees: [],
  }));
  return {
    worktrees: trees.slice(0, 100).map((tree) => ({
      id: wireId(tree.path),
      branch: (tree.branch ?? tree.head.slice(0, 12)).slice(0, 300),
      name: projectName(tree.path).slice(0, 300),
      main: tree.isMain,
      missing: tree.missing,
    })),
  };
}

export async function workspaceRecords(
  source: WorkspaceSource,
  query: WorkspaceQuery,
): Promise<unknown> {
  const { sessions, stored } = source;
  const { kind, projects, sessionId } = query;
  const session = sessionId
    ? sessions.find((entry) => entry.id === sessionId)
    : undefined;
  switch (kind) {
    case "catalog":
      return mobileProviders();
    case "theme":
      return themePalette();
    case "activity":
      return activityFeed(sessions, stored, projects);
    case "crew":
      return crewMembers(getTeammatesState(), listVibes(), sessions, projects);
    case "tasks":
      return crewTasks(
        getTeammatesState(),
        session ? [session] : sessions,
        projects,
      );
    case "usage":
      return usage(projects);
    case "skills":
      return skills(projects);
    case "automations":
      return automations(projects);
    case "worktrees":
      return worktrees(projects);
    case "goals": {
      const goal = sessionId ? await loadSessionGoal(sessionId) : null;
      return {
        goal: goal
          ? {
              text: goal.goal,
              state: goal.pausedAt ? "paused" : (goal.outcome ?? "active"),
              startedAt: goal.startedAt,
              updatedAt: goal.updatedAt,
            }
          : null,
      };
    }
    case "checkpoints": {
      if (!session) return { checkpoints: [] };
      const cwd = sessionWorkCwd(session);
      const { files } = await sessionCheckpointStatus(session.id, cwd);
      if (files.length === 0) return { checkpoints: [] };
      return {
        checkpoints: [
          {
            id: checkpointId(
              session,
              files.map((file) => file.relative),
            ),
            at: Math.round(
              session.blocks.find((block) => block.startedAt)?.startedAt ?? 0,
            ),
            files: files.length,
            excluded: "Ignored files and changes made outside this session",
            restorable: !session.busy,
          },
        ],
      };
    }
    default:
      throw new MobileFailure("unsupported");
  }
}
