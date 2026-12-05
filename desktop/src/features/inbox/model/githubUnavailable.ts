// FILE: githubUnavailable.ts
// Purpose: Turn the GitHub CLI's failure into the one action that fixes it.
//          `gh` reports everything as prose, and a message alone leaves the
//          reader to work out that `gh auth login` is the fix.
// Layer: model
//
// The phrases below are the ones `crates/app-core/src/github_failure.rs`
// produces, and its tests assert those exact sentences. Matching on them keeps
// the UI from needing a second protocol field; an unrecognised failure is shown
// as it came, never as a generic "something went wrong".

export type GithubUnavailableReason =
  | "not-installed"
  | "not-authenticated"
  | "rate-limited";

export type GithubFix = {
  reason: GithubUnavailableReason;
  /** The command that fixes it, when one does. Shown to be copied, not run. */
  command?: string;
  /** What the reader should do, in one line. */
  hint: string;
};

export function githubFixFor(message: string): GithubFix | null {
  const text = message.toLowerCase();
  // A missing item is not a missing sign-in, even though that message mentions
  // `gh auth login` as one of the two things to check: it already says what to
  // do, and a command card would send the reader down the wrong path.
  if (text.includes("not found")) return null;
  if (text.includes("gh-not-installed") || text.includes("not installed"))
    return {
      reason: "not-installed",
      command: "brew install gh",
      hint: "Install the GitHub CLI, then check again. On Linux use your package manager.",
    };
  if (
    text.includes("gh-not-authenticated") ||
    text.includes("not signed in") ||
    text.includes("gh auth login")
  )
    return {
      reason: "not-authenticated",
      command: "gh auth login",
      hint: "Sign in to GitHub in a terminal, then check again.",
    };
  if (text.includes("rate-limited") || text.includes("rate limiting"))
    return {
      reason: "rate-limited",
      // GitHub's own wait is in the message; nothing this desktop can do but wait.
      hint: "Nothing is lost. Check again once the limit resets.",
    };
  return null;
}
