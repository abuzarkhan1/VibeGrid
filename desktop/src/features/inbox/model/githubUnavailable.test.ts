import { describe, expect, it } from "vitest";
import { githubFixFor } from "./githubUnavailable";

// These are the sentences `crates/app-core/src/github_failure.rs` produces.
const NOT_INSTALLED =
  "GitHub CLI (`gh`) is not installed. Install it with `brew install gh` (or your package manager), then try again.";
const NOT_AUTHENTICATED =
  "GitHub CLI is not signed in. Run `gh auth login`, then try again.";
const RATE_LIMITED =
  "GitHub is rate limiting this account. Try again in 2 minutes.";

describe("what to do about a GitHub CLI failure", () => {
  it("names the command that fixes a missing or signed-out CLI", () => {
    expect(githubFixFor(NOT_INSTALLED)).toMatchObject({
      reason: "not-installed",
      command: "brew install gh",
    });
    expect(githubFixFor(NOT_AUTHENTICATED)).toMatchObject({
      reason: "not-authenticated",
      command: "gh auth login",
    });
  });

  it("offers no command for a rate limit, because none would help", () => {
    const fix = githubFixFor(RATE_LIMITED);
    expect(fix?.reason).toBe("rate-limited");
    expect(fix?.command).toBeUndefined();
    expect(fix?.hint).toContain("Nothing is lost");
  });

  it("leaves an unrecognised failure to speak for itself", () => {
    // A newer `gh` must not be turned into a generic message.
    expect(githubFixFor("fatal: could not read Username for 'https://github.com'")).toBeNull();
    // A repository problem is not a CLI problem, even though its message names
    // `gh auth login` as one of the two things to check.
    expect(
      githubFixFor(
        "That pull request or repository was not found. Check the number, or run `gh auth login` if it may be private.",
      ),
    ).toBeNull();
  });
});
