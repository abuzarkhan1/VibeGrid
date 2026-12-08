import {
  CheckCircle,
  CircleDot,
  CircleX,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type IconComponent,
} from "../../../shared/ui/icons";
import { ProjectDot } from "../../projects/ui/ProjectDot";
import { ProjectLogoIcon } from "../../projects/ui/ProjectLogoIcon";
import {
  inboxItemStatus,
  type GithubLabel,
  type InboxItem,
} from "../model/githubTasks";
import type { CiRepairRequest } from "../model/ciRepair";
import type { SessionSummary } from "../../sessions/data/sessionStore";
import type { RecentProject } from "../../projects/model/recents";
import { projectKey, projectName } from "../../../shared/lib/paths";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  resolveTabGroupColor,
  resolveTabGroupLogo,
} from "../../workspace/model/tabGroups";
import type { useTabGroupLogos } from "../../projects/hooks/useTabGroupLogos";

// One height for the whole detail action row; `border` is inside it, so the
// outline variant lines up with the filled and ghost ones.
export const ACTION = "inline-flex items-center gap-1.5 rounded-md px-3 text-[12px]";
export const ACTION_FILLED = `${ACTION} h-6 bg-content text-background-base hover:bg-content/80`;
export const ACTION_OUTLINE = `${ACTION} h-7 border border-content/15 text-content/80 hover:bg-content/5`;
export const ACTION_PANEL_HEADER = `${ACTION} h-6 text-content/70 hover:bg-content/10 hover:text-content`;
export const ACTION_GHOST = `${ACTION} h-7 text-content/70 hover:bg-content/10 hover:text-content`;

export type InboxProjectOption = {
  path: string;
  name: string;
  logoPath: string | null;
  projectColor: string;
};

export function inboxProjectOptions(
  projects: RecentProject[],
  logos: ReturnType<typeof useTabGroupLogos>,
): InboxProjectOption[] {
  const colors = loadTabGroupColors();
  const custom = loadTabGroupCustomColors();
  return [...projects]
    .map((project) => {
      const name = projectName(project.path);
      const key = projectKey(project.path);
      return {
        path: project.path,
        name,
        logoPath: resolveTabGroupLogo(key, logos),
        projectColor: resolveTabGroupColor(key, colors, custom, name),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function InboxProjectMark({
  project,
}: {
  project: Pick<InboxProjectOption, "name" | "logoPath" | "projectColor">;
}) {
  if (project.logoPath) {
    return (
      <ProjectLogoIcon
        path={project.logoPath}
        className="size-3.5 shrink-0 rounded-sm"
        imageClassName="size-3.5"
      />
    );
  }
  return (
    <ProjectDot
      color={project.projectColor}
      className="size-3 shrink-0"
    />
  );
}

export type CiRepairProps = {
  repairSessions?: readonly SessionSummary[];
  onRepairChecks?: (
    item: InboxItem,
    request: CiRepairRequest,
    sessionId?: string,
  ) => Promise<void>;
};

export function InboxLabel({
  label,
  compact = false,
}: {
  label: GithubLabel;
  compact?: boolean;
}) {
  const color = labelColor(label.color);
  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1 rounded px-1.5 py-px text-content-muted bg-content/8 ${
        compact ? "max-w-20 text-[10px]" : "text-[11px]"
      }`}
    >
      {color ? (
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="min-w-0 truncate">{label.name}</span>
    </span>
  );
}

export function labelColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  return `#${hex}`;
}

export function inboxShowsFullFileDiff(item: InboxItem): boolean {
  return item.provider === "github" && item.kind === "pr";
}

type InboxStatusMark = {
  Icon: IconComponent;
  className: string;
  label: string;
};

/** Status reads from the glyph first and the color second, so it survives color blindness. */
export function inboxStatusMark(item: InboxItem): InboxStatusMark {
  const label = inboxItemStatus(item);
  const pr = item.kind === "pr";
  if (label === "Draft") {
    return {
      Icon: GitPullRequestDraft,
      className: "text-content/50",
      label,
    };
  }
  if (label === "Merged") {
    return { Icon: GitMerge, className: "text-state-done", label };
  }
  if (label === "Closed") {
    if (
      item.provider === "github" &&
      item.kind === "issue" &&
      item.stateReason?.trim().toLowerCase() === "completed"
    ) {
      return { Icon: CheckCircle, className: "text-state-done", label };
    }
    return {
      Icon: pr ? GitPullRequestClosed : CircleX,
      className: "text-state-danger/90",
      label,
    };
  }
  return {
    Icon: pr ? GitPullRequest : CircleDot,
    className: "text-state-done/90",
    label,
  };
}
