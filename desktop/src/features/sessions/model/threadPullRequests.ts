// FILE: threadPullRequests.ts
// Purpose: Pull requests a conversation mentions — identity, dedupe and order —
//          so a thread can say how many it has without any network call.
// Layer: Sessions model (pure)
// Exports: PullRequestLink, parsePullRequestLinks, collectionPullRequests,
//          newestPullRequest

/** One pull request a thread talks about. */
export type PullRequestLink = {
  /** Canonical identity: `${host}/${owner}/${repo}/${number}`, lower-cased. */
  readonly key: string;
  /** The web URL as written in the transcript, minus query and fragment. */
  readonly url: string;
  readonly host: string;
  readonly repository: string;
  readonly number: number;
};

/** GitHub, GitLab (`/-/merge_requests/N`) and Bitbucket (`/pull-requests/N`). */
const PULL_REQUEST_URL =
  /\bhttps?:\/\/([a-z0-9.-]+)\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/(?:pull|pull-requests|-?\/?merge_requests)\/(\d+)/gi;

/** `owner/repo#123`, the shorthand an agent writes in prose. */
const SHORTHAND = /\b([A-Za-z0-9][A-Za-z0-9-]{0,37})\/([A-Za-z0-9._-]+)#(\d{1,9})\b/g;

const MAX_LINKS = 50;

function link(
  host: string,
  owner: string,
  repository: string,
  number: number,
  url: string,
): PullRequestLink | null {
  const parsed = Number(number);
  if (!host || !owner || !repository || !Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  const repo = `${owner}/${repository}`;
  return {
    key: `${host.toLowerCase()}/${repo.toLowerCase()}/${parsed}`,
    url: url.replace(/[?#].*$/, "").replace(/\/+$/, ""),
    host: host.toLowerCase(),
    repository: repo,
    number: parsed,
  };
}

/**
 * Pull requests mentioned in a piece of text, in the order they appear, without
 * duplicates. Shorthand resolves against the thread's GitHub repository when it is
 * known, because `owner/repo#12` alone cannot prove it is the same host.
 */
export function parsePullRequestLinks(
  text: string,
  options: { readonly repository?: string | null } = {},
): PullRequestLink[] {
  if (!text) return [];
  const found: PullRequestLink[] = [];
  const seen = new Set<string>();
  const push = (entry: PullRequestLink | null) => {
    if (!entry || seen.has(entry.key)) return;
    seen.add(entry.key);
    found.push(entry);
  };
  for (const match of text.matchAll(PULL_REQUEST_URL)) {
    const [url, host, owner, repository, number] = match;
    push(link(host!, owner!, repository!, Number(number), url));
  }
  const repository = options.repository?.trim() ?? "";
  const separator = repository.indexOf("/");
  if (separator > 0) {
    const owner = repository.slice(0, separator);
    const name = repository.slice(separator + 1);
    for (const match of text.matchAll(SHORTHAND)) {
      // Only the thread's own repository counts; another repo's shorthand is a
      // reference, not a pull request this thread opened.
      if (match[1]!.toLowerCase() !== owner.toLowerCase()) continue;
      if (match[2]!.toLowerCase() !== name.toLowerCase()) continue;
      push(
        link(
          "github.com",
          owner,
          name,
          Number(match[3]),
          `https://github.com/${owner}/${name}/pull/${match[3]}`,
        ),
      );
    }
  }
  return found.slice(0, MAX_LINKS);
}

type WithText = { readonly text?: string; readonly detail?: string };

/**
 * Every pull request this conversation mentions, in the order the thread first
 * mentions it. A repeated mention updates the stored link in place.
 */
export function collectionPullRequests(
  blocks: readonly WithText[],
  options: { readonly repository?: string | null } = {},
): PullRequestLink[] {
  const ordered: PullRequestLink[] = [];
  const index = new Map<string, number>();
  for (const block of blocks) {
    for (const link of parsePullRequestLinks(
      `${block.text ?? ""}\n${block.detail ?? ""}`,
      options,
    )) {
      const at = index.get(link.key);
      if (at === undefined) {
        index.set(link.key, ordered.length);
        ordered.push(link);
      } else {
        ordered[at] = link;
      }
    }
  }
  return ordered;
}

/** How many distinct pull requests a thread mentions. */
export function threadPullRequestCount(
  blocks: readonly WithText[],
  options: { readonly repository?: string | null } = {},
): number {
  return collectionPullRequests(blocks, options).length;
}

/** The most recently mentioned pull request, for a one-click jump. */
export function newestPullRequest(
  blocks: readonly WithText[],
  options: { readonly repository?: string | null } = {},
): PullRequestLink | null {
  // The last block that mentions a pull request wins, not the last new one.
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]!;
    const links = parsePullRequestLinks(
      `${block.text ?? ""}\n${block.detail ?? ""}`,
      options,
    );
    if (links.length > 0) return links[links.length - 1]!;
  }
  return null;
}
