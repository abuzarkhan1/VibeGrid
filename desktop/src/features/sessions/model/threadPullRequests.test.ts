import { describe, expect, it } from "vitest";
import {
  collectionPullRequests,
  newestPullRequest,
  parsePullRequestLinks,
  threadPullRequestCount,
} from "./threadPullRequests";

describe("parsePullRequestLinks", () => {
  it("reads a GitHub pull request and keeps only its canonical address", () => {
    expect(
      parsePullRequestLinks("Opened https://github.com/Acme/App/pull/42/files?w=1#diff."),
    ).toEqual([
      {
        key: "github.com/acme/app/42",
        url: "https://github.com/Acme/App/pull/42",
        host: "github.com",
        repository: "Acme/App",
        number: 42,
      },
    ]);
  });

  it("reads GitLab merge requests and Bitbucket pull requests", () => {
    expect(
      parsePullRequestLinks(
        "https://gitlab.com/group/project/-/merge_requests/7 and https://bitbucket.org/team/repo/pull-requests/3",
      ).map((link) => `${link.host}/${link.repository}/${link.number}`),
    ).toEqual(["gitlab.com/group/project/7", "bitbucket.org/team/repo/3"]);
  });

  it("collapses the same pull request written twice", () => {
    expect(
      parsePullRequestLinks(
        "https://github.com/acme/app/pull/9 then https://github.com/ACME/app/pull/9/files",
      ),
    ).toHaveLength(1);
  });

  it("resolves owner/repo#12 only for the thread's own repository", () => {
    const links = parsePullRequestLinks("acme/app#12 and other/repo#3", {
      repository: "acme/app",
    });
    expect(links.map((link) => link.key)).toEqual(["github.com/acme/app/12"]);
  });

  it("ignores shorthand with no known repository", () => {
    expect(parsePullRequestLinks("acme/app#12")).toEqual([]);
  });

  it("ignores look-alikes that are not pull requests", () => {
    expect(
      parsePullRequestLinks("https://github.com/acme/app/issues/5 and acme#7 and #9"),
    ).toEqual([]);
  });
});

describe("collectionPullRequests", () => {
  it("orders by first mention and counts distinct pull requests", () => {
    const blocks = [
      { text: "opened https://github.com/acme/app/pull/1" },
      { text: "reviewed https://github.com/acme/app/pull/2" },
      { text: "fixed https://github.com/acme/app/pull/1/files" },
    ];
    expect(collectionPullRequests(blocks).map((link) => link.number)).toEqual([1, 2]);
    // The third block mentions #1 again, so it is the newest link to jump to.
    expect(threadPullRequestCount(blocks)).toBe(2);
    expect(newestPullRequest(blocks)?.number).toBe(1);
  });

  it("reads tool detail as well as the visible text", () => {
    expect(
      threadPullRequestCount([
        { text: "created a PR", detail: "https://github.com/acme/app/pull/88" },
      ]),
    ).toBe(1);
  });

  it("reports nothing for a thread with no pull requests", () => {
    expect(threadPullRequestCount([{ text: "just talk" }])).toBe(0);
    expect(newestPullRequest([])).toBeNull();
  });
});
