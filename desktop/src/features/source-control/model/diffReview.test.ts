import { describe, expect, it } from "vitest";
import {
  buildDiffReviewPrompt,
  buildFilePatchText,
  enrichDiffReview,
  formatDiffReviewForChat,
  formatReviewFindingComment,
  parseDiffReview,
  resolveReviewPath,
  type DiffReview,
} from "./diffReview";

describe("buildDiffReviewPrompt", () => {
  it("asks for JSON findings grounded in the working-tree diff", () => {
    const prompt = buildDiffReviewPrompt({
      branch: "feature/review",
      summary: "modified src/app.ts (+1 -1)",
      patch: "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-old\n+new",
    });
    expect(prompt).toContain("Return a JSON object with keys: summary, findings.");
    expect(prompt).toContain("Do not call tools. Reply with JSON only.");
    expect(prompt).toContain("Branch: feature/review");
    expect(prompt).toContain("modified src/app.ts (+1 -1)");
    expect(prompt).toContain("+new");
    expect(prompt).toContain("severity is one of: bug, test, nit");
  });

  it("falls back to detached when there is no branch", () => {
    const prompt = buildDiffReviewPrompt({
      branch: null,
      summary: "untracked new.ts (+2 -0)",
      patch: "--- a/new.ts",
    });
    expect(prompt).toContain("Branch: (detached)");
  });
});

describe("buildFilePatchText", () => {
  it("serialises a modification with a hunk header", () => {
    const patch = buildFilePatchText(
      "src/app.ts",
      "alpha\nbeta\ngamma\n",
      "alpha\nBETA\ngamma\n",
    );
    expect(patch.split("\n")[0]).toBe("--- a/src/app.ts");
    expect(patch.split("\n")[1]).toBe("+++ b/src/app.ts");
    expect(patch).toContain("@@ -1,3 +1,3 @@");
    expect(patch).toContain("-beta");
    expect(patch).toContain("+BETA");
  });

  it("returns an empty string when the file is unchanged", () => {
    expect(buildFilePatchText("same.ts", "a\nb\n", "a\nb\n")).toBe("");
  });

  it("treats a new file as additions", () => {
    const patch = buildFilePatchText("new.ts", "", "one\ntwo\n");
    expect(patch).toContain("+one");
    expect(patch).toContain("+two");
    expect(patch).not.toContain("-one");
  });
});

describe("parseDiffReview", () => {
  it("parses summary and normalised findings", () => {
    const review = parseDiffReview(
      [
        "Here is the review:",
        JSON.stringify({
          summary: "Adds a token refresh path.",
          findings: [
            {
              path: "./src/auth.ts",
              line: 42,
              side: "new",
              severity: "bug",
              title: "Handle a missing cookie",
              body: "readCookie can return null.",
            },
            {
              path: "b/src/auth.ts",
              line: "7",
              side: "old",
              severity: "missing-test",
              title: "Cover the removed branch",
              body: "Add a regression test.",
            },
            {
              path: "src/auth.ts",
              severity: "style",
              title: "Prefer early return",
            },
            { title: "missing path" },
          ],
        }),
      ].join("\n"),
    );
    expect(review).toEqual({
      summary: "Adds a token refresh path.",
      findings: [
        {
          path: "src/auth.ts",
          line: 42,
          side: "new",
          severity: "bug",
          title: "Handle a missing cookie",
          body: "readCookie can return null.",
        },
        {
          path: "b/src/auth.ts",
          line: 7,
          side: "old",
          severity: "test",
          title: "Cover the removed branch",
          body: "Add a regression test.",
        },
        {
          path: "src/auth.ts",
          line: null,
          side: "new",
          severity: "nit",
          title: "Prefer early return",
          body: "",
        },
      ],
    });
  });

  it("accepts a clean review with no findings", () => {
    expect(parseDiffReview('{"summary":"Looks good.","findings":[]}')).toEqual({
      summary: "Looks good.",
      findings: [],
    });
  });

  it("returns null when the reply is not a review object", () => {
    expect(parseDiffReview("no json here")).toBeNull();
    expect(parseDiffReview('{"findings":[]}')).toBeNull();
  });

  it("derives a title from the body when title is omitted", () => {
    const review = parseDiffReview(
      JSON.stringify({
        summary: "Changes",
        findings: [
          { path: "a.ts", line: 3, body: "Fix the null check.\nMore detail." },
        ],
      }),
    );
    expect(review?.findings[0]).toMatchObject({
      title: "Fix the null check.",
      body: "Fix the null check.\nMore detail.",
    });
  });
});

describe("review path and line enrichment", () => {
  const files = [
    {
      relative: "src/auth.ts",
      original: "const a = 1;\nreadCookie();\n",
      current: "const a = 1;\nconst token = readCookie();\n",
    },
  ];

  it("resolves diff prefixes and suffixes against known files", () => {
    expect(resolveReviewPath("src/auth.ts", ["src/auth.ts"])).toBe(
      "src/auth.ts",
    );
    expect(resolveReviewPath("b/src/auth.ts", ["src/auth.ts"])).toBe(
      "src/auth.ts",
    );
    expect(resolveReviewPath("/repo/src/auth.ts", ["src/auth.ts"])).toBe(
      "src/auth.ts",
    );
    expect(resolveReviewPath("other.ts", ["src/auth.ts"])).toBeNull();
  });

  it("attaches the source line for the finding side", () => {
    const review: DiffReview = {
      summary: "Token change",
      findings: [
        {
          path: "b/src/auth.ts",
          line: 2,
          side: "new",
          severity: "bug",
          title: "Check null cookie",
          body: "",
        },
        {
          path: "src/auth.ts",
          line: 2,
          side: "old",
          severity: "nit",
          title: "Old call",
          body: "",
        },
      ],
    };
    const enriched = enrichDiffReview(review, files);
    expect(enriched.findings[0]).toMatchObject({
      path: "src/auth.ts",
      lineText: "const token = readCookie();",
    });
    expect(enriched.findings[1]).toMatchObject({
      path: "src/auth.ts",
      lineText: "readCookie();",
    });
  });

  it("formats findings as diff comments and chat text", () => {
    const finding = {
      path: "src/auth.ts",
      line: 2,
      side: "new" as const,
      severity: "bug" as const,
      title: "Check null cookie",
      body: "readCookie can return null.",
      lineText: "const token = readCookie();",
    };
    expect(formatReviewFindingComment(finding)).toBe(
      [
        "Diff comment on `src/auth.ts:2`:",
        "",
        "> +const token = readCookie();",
        "",
        "Check null cookie",
        "",
        "readCookie can return null.",
      ].join("\n"),
    );
    expect(
      formatReviewFindingComment({ ...finding, lineText: undefined }),
    ).toBe(
      [
        "Diff comment on `src/auth.ts:2`:",
        "",
        "Check null cookie",
        "",
        "readCookie can return null.",
      ].join("\n"),
    );
    const chat = formatDiffReviewForChat({
      summary: "Token change",
      findings: [finding],
    });
    expect(chat).toContain("Review summary: Token change");
    expect(chat).toContain("Diff comment on `src/auth.ts:2`:");
  });

  it("notes a clean review in chat text", () => {
    expect(
      formatDiffReviewForChat({ summary: "Looks good.", findings: [] }),
    ).toBe("Review summary: Looks good.\n\nNo issues found in the working-tree diff.");
  });
});
