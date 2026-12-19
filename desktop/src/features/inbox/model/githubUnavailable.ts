export type GithubUnavailableReason =
  | "not-installed"
  | "not-authenticated"
  | "rate-limited";

export type GithubFix = {
  reason: GithubUnavailableReason;
  command?: string;
  hint: string;
};

export function githubFixFor(message: string): GithubFix | null {
  const text = message.toLowerCase();
  // EXTERNAL(GitHub CLI): gh error prose for a missing item or repository also mentions `gh
  // auth login` as a diagnostic step, so "not found" must be excluded before matching auth
  // failures.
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
      hint: "Nothing is lost. Check again once the limit resets.",
    };
  return null;
}
