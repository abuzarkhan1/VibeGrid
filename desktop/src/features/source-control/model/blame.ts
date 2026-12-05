import { formatRelativeTime } from "../../inbox/model/githubTasks";

/** Mirrors the host's `GitBlameLine`. */
export type BlameLine = {
  sha: string;
  shortSha: string;
  author: string;
  authorEmail: string;
  timestamp: number;
  summary: string;
  uncommitted: boolean;
};

export function blameIdentityLabel(blame: BlameLine): string {
  const author = blame.author.trim();
  const sha = blame.shortSha.trim();
  if (author && sha) return `${author} · ${sha}`;
  return author || sha;
}

export function blameWhenLabel(blame: BlameLine, now = Date.now()): string {
  if (blame.uncommitted || !Number.isFinite(blame.timestamp) || blame.timestamp <= 0) {
    return "";
  }
  return formatRelativeTime(
    new Date(blame.timestamp * 1000).toISOString(),
    now,
  );
}
