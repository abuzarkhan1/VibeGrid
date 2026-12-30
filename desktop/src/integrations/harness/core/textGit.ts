import { gitRangeContext, gitStagedContext } from "../../../platform/tauri/fs";
import {
  buildBranchNamePrompt,
  buildCommitMessagePrompt,
  buildPrContentPrompt,
  formatCommitMessage,
  parseBranchName,
  parseCommitMessage,
  parsePrContent,
  type PrContent,
} from "../../../features/source-control/model/gitText";

const GIT_TIMEOUT_MS = 60_000;

export type GitTextRunner = (input: {
  cwd: string;
  prompt: string;
  timeoutMs: number;
  signal?: AbortSignal;
  providerAccountId?: string;
}) => Promise<string>;

export async function commitMessageFromText(
  run: GitTextRunner,
  input: {
    cwd: string;
    signal?: AbortSignal;
    paths?: readonly string[];
    providerAccountId?: string;
  },
): Promise<string> {
  const { cwd, signal, paths, providerAccountId } = input;
  const context = await gitStagedContext(cwd, paths);
  signal?.throwIfAborted();
  const output = await run({
    cwd,
    providerAccountId,
    prompt: buildCommitMessagePrompt({
      branch: context.branch,
      stagedSummary: context.summary,
      stagedPatch: context.patch,
    }),
    timeoutMs: GIT_TIMEOUT_MS,
    signal,
  });
  const parsed = parseCommitMessage(output);
  if (parsed) return formatCommitMessage(parsed);
  const snippet = output.trim().replace(/\s+/g, " ").slice(0, 240);
  throw new Error(
    snippet
      ? `Could not generate a commit message. Model replied: ${snippet}`
      : "Could not generate a commit message. The model returned no text.",
  );
}

export async function prContentFromText(
  run: GitTextRunner,
  cwd: string,
  providerAccountId?: string,
): Promise<PrContent & { base: string; head: string }> {
  const range = await gitRangeContext(cwd);
  let parsed: PrContent | null = null;
  try {
    parsed = parsePrContent(
      await run({
        cwd,
        providerAccountId,
        prompt: buildPrContentPrompt({
          baseBranch: range.base,
          headBranch: range.head,
          commitSummary: range.commitSummary,
          diffSummary: range.diffSummary,
          diffPatch: range.diffPatch,
        }),
        timeoutMs: GIT_TIMEOUT_MS,
      }),
    );
  } catch (error) {
    console.debug("[vibegrid] pr content", error);
  }
  return {
    title:
      parsed?.title ||
      range.commitSummary.split(/\r?\n/)[0]?.trim() ||
      `Update ${range.head}`,
    body: parsed?.body || range.commitSummary.trim(),
    base: range.base,
    head: range.head,
  };
}

export async function branchNameFromText(
  run: GitTextRunner,
  cwd: string,
  message: string,
  providerAccountId?: string,
): Promise<string | null> {
  try {
    return parseBranchName(
      await run({
        cwd,
        providerAccountId,
        prompt: buildBranchNamePrompt(message),
        timeoutMs: GIT_TIMEOUT_MS,
      }),
    );
  } catch (error) {
    console.debug("[vibegrid] branch name", error);
    return null;
  }
}
