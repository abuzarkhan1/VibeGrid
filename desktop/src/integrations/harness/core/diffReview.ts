import {
  gitDiffCompareFile,
  gitDiffFiles,
  gitFileDiff,
  type GitChangedFile,
  type GitFileDiff,
} from "../../../platform/tauri/fs";
import {
  buildDiffReviewPrompt,
  buildFilePatchText,
  enrichDiffReview,
  parseDiffReview,
  type DiffReview,
  type ReviewFileContext,
} from "../../../features/source-control/model/diffReview";
import type { HarnessId } from "../../../features/sessions/model/session";
import { forEachConcurrent } from "../../../shared/lib/concurrent";
import { runHarnessTextPrompt } from "./registry";

const REVIEW_TIMEOUT_MS = 120_000;
const DIFF_READ_CONCURRENCY = 4;
const MAX_PATCH_CHARS = 60_000;

export type WorkingTreeFileDiff = {
  file: GitChangedFile;
  diff: GitFileDiff;
};

export type WorkingTreeReviewContext = {
  summary: string;
  patch: string;
  textFiles: ReviewFileContext[];
};

async function readWorkingTreeDiff(
  cwd: string,
  file: GitChangedFile,
  head: string | null,
): Promise<GitFileDiff> {
  if (head) {
    try {
      // Comparing against HEAD folds staged and unstaged edits into one diff.
      return await gitDiffCompareFile(cwd, file.relative, "HEAD");
    } catch {
      // Unborn HEAD or an unreadable ref falls back to the index diffs.
    }
  }
  const kind = file.staged && !file.unstaged ? "staged" : "unstaged";
  return gitFileDiff(cwd, file.relative, kind);
}

/** Read staged, unstaged, and untracked working-tree changes for review. */
export async function loadWorkingTreeFileDiffs(
  cwd: string,
  signal?: AbortSignal,
): Promise<{
  branch: string | null;
  head: string | null;
  files: WorkingTreeFileDiff[];
}> {
  signal?.throwIfAborted();
  const index = await gitDiffFiles(cwd);
  signal?.throwIfAborted();
  const ordered = [...index.files].sort((a, b) =>
    a.relative.localeCompare(b.relative),
  );
  const loaded: WorkingTreeFileDiff[] = [];
  await forEachConcurrent(
    ordered,
    DIFF_READ_CONCURRENCY,
    async (file) => {
      signal?.throwIfAborted();
      const diff = await readWorkingTreeDiff(cwd, file, index.head);
      loaded.push({ file, diff });
    },
    () => !signal?.aborted,
  );
  signal?.throwIfAborted();
  loaded.sort((a, b) => a.file.relative.localeCompare(b.file.relative));
  return { branch: index.branch, head: index.head, files: loaded };
}

/** Build the prompt context from already-loaded working-tree diffs. */
export function buildWorkingTreeReviewContext(
  entries: readonly WorkingTreeFileDiff[],
): WorkingTreeReviewContext {
  const summaryLines: string[] = [];
  const patches: string[] = [];
  const textFiles: ReviewFileContext[] = [];
  let patchChars = 0;
  let truncated = false;

  for (const { file, diff } of entries) {
    const stats = `+${file.additions} -${file.deletions}`;
    if (diff.binary) {
      summaryLines.push(`${file.status} ${file.relative} (${stats}) [binary, skipped]`);
      continue;
    }
    if (diff.tooLarge) {
      summaryLines.push(`${file.status} ${file.relative} (${stats}) [too large, skipped]`);
      continue;
    }
    const patch = buildFilePatchText(file.relative, diff.original, diff.current);
    if (!patch) {
      summaryLines.push(`${file.status} ${file.relative} (${stats}) [no textual changes]`);
      continue;
    }
    summaryLines.push(`${file.status} ${file.relative} (${stats})`);
    textFiles.push({
      relative: file.relative,
      original: diff.original,
      current: diff.current,
    });
    if (patchChars >= MAX_PATCH_CHARS) {
      truncated = true;
      continue;
    }
    const remaining = MAX_PATCH_CHARS - patchChars;
    const piece =
      patch.length > remaining
        ? `${patch.slice(0, remaining)}\n[truncated]`
        : patch;
    patches.push(piece);
    patchChars += piece.length;
  }

  if (truncated) {
    summaryLines.push(`[patch truncated at ${MAX_PATCH_CHARS} characters]`);
  }
  return {
    summary: summaryLines.join("\n"),
    patch: patches.join("\n\n"),
    textFiles,
  };
}

/** Run an isolated read-only review prompt over the working-tree diff. */
export async function generateDiffReview(
  harness: HarnessId,
  cwd: string,
  signal?: AbortSignal,
  providerAccountId?: string,
): Promise<DiffReview> {
  signal?.throwIfAborted();
  const { branch, files } = await loadWorkingTreeFileDiffs(cwd, signal);
  if (files.length === 0) {
    throw new Error("No working-tree changes to review");
  }
  const context = buildWorkingTreeReviewContext(files);
  if (context.textFiles.length === 0) {
    throw new Error("No textual working-tree changes to review");
  }
  signal?.throwIfAborted();
  const output = await runHarnessTextPrompt({
    harness,
    cwd,
    providerAccountId,
    prompt: buildDiffReviewPrompt({
      branch,
      summary: context.summary,
      patch: context.patch,
    }),
    timeoutMs: REVIEW_TIMEOUT_MS,
    signal,
  });
  const parsed = parseDiffReview(output);
  if (!parsed) {
    const snippet = output.trim().replace(/\s+/g, " ").slice(0, 240);
    throw new Error(
      snippet
        ? `Could not parse the diff review. Model replied: ${snippet}`
        : "Could not parse the diff review. The model returned no text.",
    );
  }
  return enrichDiffReview(parsed, context.textFiles);
}
