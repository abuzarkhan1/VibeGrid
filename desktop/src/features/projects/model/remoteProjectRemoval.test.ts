// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canRemoveRemoteProject,
  remoteProjectLabel,
  remoteProjectTarget,
  remoteProjectThreadCount,
  remoteRemovalRefusal,
  removeRemoteProject,
} from "./remoteProjectRemoval";

it("splits a remote project key into its machine and host path", () => {
  expect(remoteProjectTarget("remote://env-1/home/me/app")).toEqual({
    environmentId: "env-1",
    hostPath: "/home/me/app",
  });
  expect(remoteProjectTarget("remote://m/C:/work/repo")).toEqual({
    environmentId: "m",
    hostPath: "/C:/work/repo",
  });
});

it("a local folder is not a remote project", () => {
  expect(remoteProjectTarget("/Users/me/app")).toBeNull();
  expect(remoteProjectTarget("~")).toBeNull();
});

it("a malformed remote key has no target", () => {
  expect(remoteProjectTarget("remote://")).toBeNull();
  expect(remoteProjectTarget("remote://machine")).toBeNull();
  expect(remoteProjectTarget("remote://machine/")).toBeNull();
});

it("refuses a folder that is not on another computer", () => {
  expect(remoteRemovalRefusal("/Users/me/app", 0)).toMatch(/another computer/);
  expect(remoteRemovalRefusal("remote://m/", 0)).toMatch(/another computer/);
});

it("refuses a remote project that still holds conversations", () => {
  expect(remoteRemovalRefusal("remote://m/home/me/app", 1)).toBe(
    "This project holds a conversation. Archive it instead.",
  );
  expect(remoteRemovalRefusal("remote://m/home/me/app", 4)).toBe(
    "This project holds 4 conversations. Archive it instead.",
  );
});

it("allows an empty remote project", () => {
  expect(remoteRemovalRefusal("remote://m/home/me/app", 0)).toBeNull();
});

it("names the folder from its host path, trailing slashes aside", () => {
  expect(remoteProjectLabel("remote://m/home/me/app")).toBe("app");
  expect(remoteProjectLabel("remote://m/C:/work/repo/")).toBe("repo");
  // A key with no folder behind it keeps its own name rather than inventing one.
  expect(remoteProjectLabel("remote://m/")).toBe("remote://m/");
});

it("offers removal only for an empty remote project a surface can count", () => {
  expect(canRemoveRemoteProject("remote://m/home/me/app", 0)).toBe(true);
  expect(canRemoveRemoteProject("remote://m/home/me/app", 2)).toBe(false);
  // A surface that cannot count its conversations must not offer this.
  expect(canRemoveRemoteProject("remote://m/home/me/app", undefined)).toBe(
    false,
  );
  // A local folder is the Delete action's job, not this one.
  expect(canRemoveRemoteProject("/Users/me/app", 0)).toBe(false);
});

const calls: { machineId: string; method: string }[] = [];
let describeReply: unknown = { capabilities: ["sidebar.removeEmptyProject"] };
let removeError: unknown = null;

vi.mock(
  "../../../features/connections/model/connections",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../features/connections/model/connections")
      >();
    return {
      // The real reader, so a cached host list is read from where it is stored.
      cachedRemoteProjectThreadCount: actual.cachedRemoteProjectThreadCount,
      // A project key names the environment; a request is addressed to the
      // connection record that environment belongs to.
      machineIdForEnvironment: vi.fn(
        async (environmentId: string) => `machine-for-${environmentId}`,
      ),
      remoteRequest: vi.fn(async (machineId: string, method: string) => {
        calls.push({ machineId, method });
        if (method === "environment.describe") {
          if (describeReply instanceof Error) throw describeReply;
          return describeReply;
        }
        if (removeError) throw removeError;
        return { cwd: "/home/me/app" };
      }),
    };
  },
);

beforeEach(() => {
  calls.length = 0;
  describeReply = { capabilities: ["sidebar.removeEmptyProject"] };
  removeError = null;
});

it("asks that computer to forget the project and reports its answer", async () => {
  expect(await removeRemoteProject("remote://m/home/me/app")).toEqual({
    removed: true,
  });
  expect(calls).toEqual([
    { machineId: "machine-for-m", method: "environment.describe" },
    { machineId: "machine-for-m", method: "projects.remove" },
  ]);
});

it("says the computer needs an update instead of leaking a method name", async () => {
  describeReply = { capabilities: ["sessions"] };
  const outcome = await removeRemoteProject("remote://m/home/me/app");
  expect(outcome.removed).toBe(false);
  expect(outcome.reason).toMatch(/does not support removing a project/);
  // The removal itself is never attempted, so nothing fails halfway.
  expect(calls.map((call) => call.method)).toEqual(["environment.describe"]);
});

it("reports the host's refusal, so a project with conversations stays", async () => {
  removeError = new Error("This project still holds 2 conversations.");
  expect(await removeRemoteProject("remote://m/home/me/app")).toEqual({
    removed: false,
    reason: "This project still holds 2 conversations.",
  });
});

it("still tries the removal when the handshake never answers", async () => {
  describeReply = new Error("that computer is offline");
  expect(await removeRemoteProject("remote://m/home/me/app")).toEqual({
    removed: true,
  });
});

it("a local folder asks no computer", async () => {
  expect(await removeRemoteProject("/Users/me/app")).toEqual({
    removed: false,
  });
  expect(calls).toEqual([]);
});

describe("counting a remote project's conversations", () => {
  const KEY = "remote://env-1/home/me/app";

  it("is unknown until the host's list has been read", () => {
    // The host can hold conversations this desktop has never seen, so an unread
    // list must not be offered a removal: unknown is not zero.
    expect(remoteProjectThreadCount(KEY)).toBeUndefined();
    expect(canRemoveRemoteProject(KEY, remoteProjectThreadCount(KEY))).toBe(
      false,
    );
  });

  it("answers from the cached host list once it exists", () => {
    localStorage.setItem(
      `vibegrid.remote-history.v2:${KEY}`,
      JSON.stringify([{ id: "a" }, { id: "b" }]),
    );
    expect(remoteProjectThreadCount(KEY)).toBe(2);
    expect(canRemoveRemoteProject(KEY, remoteProjectThreadCount(KEY))).toBe(
      false,
    );
    localStorage.setItem(`vibegrid.remote-history.v2:${KEY}`, "[]");
    expect(canRemoveRemoteProject(KEY, remoteProjectThreadCount(KEY))).toBe(
      true,
    );
  });
});
