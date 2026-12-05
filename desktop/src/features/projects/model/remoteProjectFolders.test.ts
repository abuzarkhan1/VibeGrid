// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { machineId: string; method: string; params: unknown }[] = [];
let capabilities = ["projects.additionalFolders"];
let saved: string[] = [];
let failure: Error | null = null;

vi.mock("../../connections/model/connections", () => ({
  // The key names an environment; the request needs its connection record.
  // Like the real resolver, an id that is not an environment (a connection's
  // own uuid, say) is refused rather than silently used.
  machineIdForEnvironment: vi.fn(async (environmentId: string) => {
    if (!environmentId.startsWith("env-")) {
      throw new Error(
        "That computer is no longer connected. Reconnect it and try again.",
      );
    }
    return `machine-for-${environmentId}`;
  }),
  remoteRequest: vi.fn(
    async (machineId: string, method: string, params: unknown) => {
      calls.push({ machineId, method, params });
      if (method === "environment.describe") return { capabilities };
      if (method === "projects.setFolders") {
        if (failure) throw failure;
        return {
          project: {
            id: "host-project",
            cwd: "/home/me/app",
            name: "app",
            folders: saved,
          },
        };
      }
      if (method === "projects.list") {
        return [
          { id: "host-project", cwd: "/home/me/app", name: "app", folders: ["/home/me/lib"] },
        ];
      }
      return {};
    },
  ),
}));

import {
  hostPathOfRemoteFolder,
  refreshRemoteProjectFolders,
  remoteFolderEditingIssue,
  saveRemoteProjectFolders,
} from "./remoteProjectFolders";
import {
  remotePath,
  remoteProjectFolders,
  rememberRemoteProject,
} from "../../connections/model/remoteProjects";

const KEY = "remote://env-1/home/me/app";

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  capabilities = ["projects.additionalFolders"];
  saved = [];
  failure = null;
  rememberRemoteProject("env-1", {
    id: "host-project",
    cwd: "/home/me/app",
    name: "app",
    folders: [],
  });
});

describe("remote project folders", () => {
  it("reads the host path behind a folder key", () => {
    expect(hostPathOfRemoteFolder(remotePath("env-1", "/home/me/lib"))).toBe(
      "/home/me/lib",
    );
    expect(hostPathOfRemoteFolder(remotePath("env-1", "C:/work/lib"))).toBe(
      "C:/work/lib",
    );
    expect(hostPathOfRemoteFolder("/local/path")).toBeNull();
  });

  it("saves host paths and remembers what the host kept", async () => {
    saved = ["/home/me/lib"];
    const result = await saveRemoteProjectFolders(KEY, [
      remotePath("env-1", "/home/me/lib"),
    ]);
    expect(result).toEqual([remotePath("env-1", "/home/me/lib")]);
    const set = calls.find((call) => call.method === "projects.setFolders");
    expect(set?.params).toEqual({
      cwd: "/home/me/app",
      folders: ["/home/me/lib"],
    });
    // The desktop now answers from the host's list, not from a local copy.
    expect(remoteProjectFolders(KEY)).toEqual(["/home/me/lib"]);
  });

  it("refuses a folder nested inside another before asking the host", async () => {
    await expect(
      saveRemoteProjectFolders(KEY, [
        remotePath("env-1", "/home/me/lib"),
        remotePath("env-1", "/home/me/lib/inner"),
      ]),
    ).rejects.toThrow(/is inside/);
    expect(calls.some((call) => call.method === "projects.setFolders")).toBe(
      false,
    );
  });

  it("refuses a folder that is not on that computer", async () => {
    await expect(
      saveRemoteProjectFolders(KEY, ["/local/path"]),
    ).rejects.toThrow(/not a folder on that computer/);
  });

  it("says the computer needs an update instead of failing the request", async () => {
    capabilities = ["sessions"];
    await expect(
      saveRemoteProjectFolders(KEY, [remotePath("env-1", "/home/me/lib")]),
    ).rejects.toThrow(/does not support additional project folders/);
    expect(calls.some((call) => call.method === "projects.setFolders")).toBe(
      false,
    );
  });

  it("reports the host's own refusal unchanged", async () => {
    failure = new Error("There is no folder at /home/me/lib on this computer");
    await expect(
      saveRemoteProjectFolders(KEY, [remotePath("env-1", "/home/me/lib")]),
    ).rejects.toThrow("There is no folder at /home/me/lib on this computer");
  });

  it("fills in a project remembered before folders were stored", async () => {
    await refreshRemoteProjectFolders("env-1");
    expect(remoteProjectFolders(KEY)).toEqual(["/home/me/lib"]);
  });

  it("addresses the environment, never the connection it reached", async () => {
    // An environment id and a connection id are different strings: a caller
    // that passes the connection's id gets nothing back, which is exactly the
    // bug this function's name has to keep from coming back.
    await expect(refreshRemoteProjectFolders("machine-uuid")).rejects.toThrow(
      /no longer connected/,
    );
    await refreshRemoteProjectFolders("env-1");
    expect(remoteProjectFolders(KEY)).toEqual(["/home/me/lib"]);
    // The list is asked from the machine behind that environment, not from a
    // connection id the caller happened to have.
    expect(calls[0]).toMatchObject({
      machineId: "machine-for-env-1",
      method: "projects.list",
    });
  });

  it("answers the editing issue from the handshake", async () => {
    expect(await remoteFolderEditingIssue(KEY)).toBeNull();
    capabilities = [];
    expect(await remoteFolderEditingIssue(KEY)).toMatch(
      /does not support additional project folders/,
    );
  });
});
