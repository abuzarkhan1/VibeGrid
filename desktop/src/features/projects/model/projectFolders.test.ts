// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { rememberRemoteProject } from "../../connections/model/remoteProjects";
import {
  loadProjectFolders,
  buildProjectFoldersPreamble,
  deriveProjectFolderLabels,
  findProjectFolderProblem,
  projectFolderPaths,
  projectFoldersSessionIssue,
} from "./projectFolders";

describe("projectFolderPaths", () => {
  it("puts the primary folder first and keeps the additional order", () => {
    expect(projectFolderPaths("/repos/web", ["/repos/api", "/repos/shared"])).toEqual([
      "/repos/web",
      "/repos/api",
      "/repos/shared",
    ]);
  });

  it("normalizes trailing slashes and drops duplicates of the primary", () => {
    expect(projectFolderPaths("/repos/web/", ["/repos/web", "/repos/api/"])).toEqual([
      "/repos/web",
      "/repos/api",
    ]);
  });

  it("is just the primary for a single-folder project", () => {
    expect(projectFolderPaths("/repos/web", [])).toEqual(["/repos/web"]);
  });
});

describe("findProjectFolderProblem", () => {
  it("accepts distinct sibling folders", () => {
    expect(findProjectFolderProblem(["/repos/web", "/repos/api", "/repos/shared"])).toBeNull();
  });

  it("requires at least one folder", () => {
    expect(findProjectFolderProblem([])).toBe("Add at least one folder.");
  });

  it("rejects relative paths", () => {
    expect(findProjectFolderProblem(["/repos/web", "api"])).toBe("Use an absolute path: api");
  });

  it("accepts Windows drive and UNC paths", () => {
    expect(findProjectFolderProblem(["C:\\repos\\web", "\\\\server\\share\\api"])).toBeNull();
  });

  it("rejects the same folder twice, ignoring trailing slashes", () => {
    expect(findProjectFolderProblem(["/repos/web", "/repos/web/"])).toBe(
      "web is already in this project.",
    );
  });

  it("rejects a folder nested inside another, in either order", () => {
    expect(findProjectFolderProblem(["/repos", "/repos/api"])).toBe(
      "api is inside repos. Add only one of them.",
    );
    expect(findProjectFolderProblem(["/repos/api", "/repos"])).toBe(
      "api is inside repos. Add only one of them.",
    );
  });
});

describe("deriveProjectFolderLabels", () => {
  it("uses the folder name when it is unique", () => {
    expect(deriveProjectFolderLabels(["/repos/web", "/repos/api"])).toEqual(["web", "api"]);
  });

  it("adds parent segments until duplicate names differ", () => {
    expect(deriveProjectFolderLabels(["/a/server/api", "/b/client/api", "/c/web"])).toEqual([
      "server/api",
      "client/api",
      "web",
    ]);
  });
});

describe("buildProjectFoldersPreamble", () => {
  it("is null for a single-folder project", () => {
    expect(
      buildProjectFoldersPreamble({ primaryFolder: "/repos/web", additionalFolders: [] }),
    ).toBeNull();
  });

  it("lists every folder and marks the primary one", () => {
    expect(
      buildProjectFoldersPreamble({
        primaryFolder: "/repos/web",
        additionalFolders: ["/repos/api"],
      }),
    ).toBe(
      [
        "<project_folders>",
        "This project spans several folders. You can read and edit all of them:",
        "- web: /repos/web (primary)",
        "- api: /repos/api",
        "Use absolute paths for files outside the primary folder.",
        "</project_folders>",
      ].join("\n"),
    );
  });

  it("names the checkout a worktree primary shadows", () => {
    expect(
      buildProjectFoldersPreamble({
        primaryFolder: "/worktrees/web-2",
        additionalFolders: ["/repos/api"],
        worktreeOf: "/repos/web",
      }),
    ).toBe(
      [
        "<project_folders>",
        "This project spans several folders. You can read and edit all of them:",
        "- web-2: /worktrees/web-2 (primary, worktree of /repos/web)",
        "- api: /repos/api",
        "Edit the primary folder only inside its worktree path above, never in the original checkout. The other folders are not isolated: edits there apply directly.",
        "Use absolute paths for files outside the primary folder.",
        "</project_folders>",
      ].join("\n"),
    );
  });
});

describe("projectFoldersSessionIssue", () => {
  it("allows Codex, Claude and Antigravity chats, in a checkout or a worktree", () => {
    expect(projectFoldersSessionIssue({ provider: "codex" })).toBeNull();
    expect(projectFoldersSessionIssue({ provider: "claude" })).toBeNull();
    expect(projectFoldersSessionIssue({ provider: "antigravity" })).toBeNull();
  });

  it("refuses providers that cannot be granted the extra folders", () => {
    expect(projectFoldersSessionIssue({ provider: "opencode" })).toBe(
      "OpenCode cannot access a project's additional folders. Use Codex, Claude or Antigravity for this multi-folder project.",
    );
  });
});

describe("findProjectFolderProblem", () => {
  it("accepts distinct sibling folders", () => {
    expect(findProjectFolderProblem(["/repos/web", "/repos/api", "/repos/shared"])).toBeNull();
  });

  it("requires at least one folder", () => {
    expect(findProjectFolderProblem([])).toBe("Add at least one folder.");
  });

  it("rejects relative paths", () => {
    expect(findProjectFolderProblem(["/repos/web", "api"])).toBe("Use an absolute path: api");
  });

  it("accepts Windows drive and UNC paths", () => {
    expect(findProjectFolderProblem(["C:\\repos\\web", "\\\\server\\share\\api"])).toBeNull();
  });

  it("rejects the same folder twice, ignoring trailing slashes", () => {
    expect(findProjectFolderProblem(["/repos/web", "/repos/web/"])).toBe(
      "web is already in this project.",
    );
  });

  it("rejects a folder nested inside another, in either order", () => {
    expect(findProjectFolderProblem(["/repos", "/repos/api"])).toBe(
      "api is inside repos. Add only one of them.",
    );
    expect(findProjectFolderProblem(["/repos/api", "/repos"])).toBe(
      "api is inside repos. Add only one of them.",
    );
  });
});

describe("deriveProjectFolderLabels", () => {
  it("uses the folder name when it is unique", () => {
    expect(deriveProjectFolderLabels(["/repos/web", "/repos/api"])).toEqual(["web", "api"]);
  });

  it("adds parent segments until duplicate names differ", () => {
    expect(deriveProjectFolderLabels(["/a/server/api", "/b/client/api", "/c/web"])).toEqual([
      "server/api",
      "client/api",
      "web",
    ]);
  });
});

describe("buildProjectFoldersPreamble", () => {
  it("is null for a single-folder project", () => {
    expect(
      buildProjectFoldersPreamble({ primaryFolder: "/repos/web", additionalFolders: [] }),
    ).toBeNull();
  });

  it("lists every folder and marks the primary one", () => {
    expect(
      buildProjectFoldersPreamble({
        primaryFolder: "/repos/web",
        additionalFolders: ["/repos/api"],
      }),
    ).toBe(
      [
        "<project_folders>",
        "This project spans several folders. You can read and edit all of them:",
        "- web: /repos/web (primary)",
        "- api: /repos/api",
        "Use absolute paths for files outside the primary folder.",
        "</project_folders>",
      ].join("\n"),
    );
  });

  it("names the checkout a worktree primary shadows", () => {
    expect(
      buildProjectFoldersPreamble({
        primaryFolder: "/worktrees/web-2",
        additionalFolders: ["/repos/api"],
        worktreeOf: "/repos/web",
      }),
    ).toBe(
      [
        "<project_folders>",
        "This project spans several folders. You can read and edit all of them:",
        "- web-2: /worktrees/web-2 (primary, worktree of /repos/web)",
        "- api: /repos/api",
        "Edit the primary folder only inside its worktree path above, never in the original checkout. The other folders are not isolated: edits there apply directly.",
        "Use absolute paths for files outside the primary folder.",
        "</project_folders>",
      ].join("\n"),
    );
  });
});

describe("projectFoldersSessionIssue", () => {
  it("allows Codex, Claude and Antigravity chats, in a checkout or a worktree", () => {
    expect(projectFoldersSessionIssue({ provider: "codex" })).toBeNull();
    expect(projectFoldersSessionIssue({ provider: "claude" })).toBeNull();
    expect(projectFoldersSessionIssue({ provider: "antigravity" })).toBeNull();
  });

  it("refuses providers that cannot be granted the extra folders", () => {
    expect(projectFoldersSessionIssue({ provider: "opencode" })).toBe(
      "OpenCode cannot access a project's additional folders. Use Codex, Claude or Antigravity for this multi-folder project.",
    );
  });
});

describe("a project on another computer", () => {
  it("reads the host's folders as rail keys under that machine", () => {
    rememberRemoteProject("env-1", {
      id: "host-project",
      cwd: "/home/me/app",
      name: "app",
      folders: ["/home/me/lib", "C:/work/shared"],
    });
    // The host stores host paths; every view here works in rail keys, so the
    // explorer's extra roots and the folder labels come out the same as local.
    expect(loadProjectFolders("remote://env-1/home/me/app")).toEqual([
      "remote://env-1/home/me/lib",
      "remote://env-1/C:/work/shared",
    ]);
    expect(
      deriveProjectFolderLabels([
        "remote://env-1/home/me/app",
        "remote://env-1/home/me/lib",
      ]),
    ).toEqual(["app", "lib"]);
  });

  it("does not confuse a local project's stored folders with a remote one", () => {
    localStorage.setItem(
      "vibegrid.projectFolders.v1",
      JSON.stringify({ "/work/main": ["/work/lib"] }),
    );
    expect(loadProjectFolders("/work/main")).toEqual(["/work/lib"]);
    expect(loadProjectFolders("remote://env-9/work/main")).toEqual([]);
  });
});

describe("the explorer's extra roots for a remote project", () => {
  it("keeps rail keys intact through normalization", () => {
    // FileTree normalizes every root it is given; a key that loses its machine
    // part would point at a folder on this computer that does not exist.
    expect(
      projectFolderPaths("remote://env-1/home/me/app", [
        "remote://env-1/home/me/lib",
      ]),
    ).toEqual(["remote://env-1/home/me/app", "remote://env-1/home/me/lib"]);
  });
});

describe("a tab working in a worktree", () => {
  it("keeps the project's folders, because a worktree is the same project", () => {
    rememberRemoteProject("env-1", {
      id: "host-project",
      cwd: "/home/me/app",
      name: "app",
      folders: ["/home/me/lib"],
    });
    expect(
      loadProjectFolders("remote://env-1/home/me/app/.vibegrid/worktrees/fix"),
    ).toEqual(["remote://env-1/home/me/lib"]);
  });
});
