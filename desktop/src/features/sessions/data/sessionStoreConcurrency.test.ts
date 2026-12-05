// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function loadStore() {
  vi.resetModules();
  return import("./sessionStore");
}

function session(id: string) {
  return {
    id,
    cwd: "/tmp/project",
    harness: "cursor" as const,
    model: "",
    modelSettings: {},
    runtimeMode: "supervised" as const,
    title: "",
    blocks: [{ id: "user", role: "user" as const, text: "hello" }],
    busy: true,
  };
}

afterEach(() => {
  mocks.invoke.mockReset();
  localStorage.clear();
});

describe("session persistence concurrency", () => {
  it("drains worker writes before deleting a lead and strips ownership from later snapshots", async () => {
    const firstWrite = deferred<unknown>();
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      return command === "session_upsert" && commands.length === 1
        ? firstWrite.promise
        : Promise.resolve();
    });
    const { deleteSession, upsertSession } = await loadStore();
    const worker = { ...session("worker"), orchestrationLeadId: "lead" };
    const writing = upsertSession(worker);
    await vi.waitFor(() => expect(commands).toEqual(["session_upsert"]));
    const queued = upsertSession(worker);
    const deleting = deleteSession("lead");
    expect(commands).toEqual(["session_upsert"]);
    firstWrite.resolve(undefined);
    await Promise.all([writing, queued, deleting]);
    expect(commands).toEqual([
      "session_upsert",
      "session_upsert",
      "session_delete",
    ]);
    await upsertSession(worker);
    for (const [, args] of mocks.invoke.mock.calls
      .slice(1)
      .filter(([command]) => command === "session_upsert")) {
      expect(args.session.blocks[0].orchestrationLeadId).toBeUndefined();
    }
  });

  it("serializes deletion after an active write and drops a queued late upsert", async () => {
    const firstWrite = deferred<unknown>();
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      if (command === "session_upsert") return firstWrite.promise;
      return Promise.resolve();
    });
    const { deleteSession, upsertSession } = await loadStore();

    const writing = upsertSession(session("s1"));
    await vi.waitFor(() => expect(commands).toEqual(["session_upsert"]));
    const lateWrite = upsertSession({ ...session("s1"), title: "late" });
    const deleting = deleteSession("s1");

    expect(commands).toEqual(["session_upsert"]);
    firstWrite.resolve({
      id: "s1",
      cwd: "/tmp/project",
      harness: "cursor",
      model: "",
      runtimeMode: "supervised",
      title: "",
      createdAt: 1,
      updatedAt: 1,
    });
    await Promise.all([writing, lateWrite, deleting]);

    expect(commands).toEqual(["session_upsert", "session_delete"]);
  });

  it("keeps hard-deleted ids tombstoned across renderer module reloads", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const first = await loadStore();
    await first.deleteSession("s1");
    expect(first.isSessionDeleted("s1")).toBe(true);

    const reloaded = await loadStore();
    expect(reloaded.isSessionDeleted("s1")).toBe(true);
    await expect(reloaded.upsertSession(session("s1"))).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("bounds durable tombstones to the most recent deletions", async () => {
    await loadStore();
    const { isSessionDeleted, markSessionDeleted } =
      await import("../model/deletedSessions");
    for (let index = 0; index < 501; index += 1) {
      markSessionDeleted(`session-${index}`);
    }
    const saved: unknown = JSON.parse(
      localStorage.getItem("vibegrid.deleted-session-ids.v1") ?? "[]",
    );
    expect(saved).toHaveLength(500);
    expect(isSessionDeleted("session-0")).toBe(false);
    expect(isSessionDeleted("session-500")).toBe(true);
  });

  it("rolls back a durable tombstone when native deletion fails", async () => {
    const error = new Error("delete failed");
    mocks.invoke.mockRejectedValue(error);
    const store = await loadStore();
    await expect(store.deleteSession("s1")).rejects.toBe(error);
    expect(store.isSessionDeleted("s1")).toBe(false);
    const reloaded = await loadStore();
    expect(reloaded.isSessionDeleted("s1")).toBe(false);
  });

  it("discards a draft-only record before reusing its open session id", async () => {
    const firstWrite = deferred<unknown>();
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      if (commands.length === 1) return firstWrite.promise;
      return Promise.resolve({
        id: "s1",
        cwd: "/tmp/project",
        harness: "cursor",
        model: "",
        runtimeMode: "supervised",
        title: "",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const { discardDraftSessionRecord, upsertSession } = await loadStore();

    const draftWrite = upsertSession(session("s1"));
    await vi.waitFor(() => expect(commands).toEqual(["session_upsert"]));
    const discarding = discardDraftSessionRecord("s1");
    const laterTurn = upsertSession({ ...session("s1"), title: "later" });

    firstWrite.resolve(undefined);
    await Promise.all([draftWrite, discarding, laterTurn]);
    expect(commands).toEqual([
      "session_upsert",
      "session_delete",
      "session_upsert",
    ]);
  });

  it("drains queued saves before detaching a removed worktree", async () => {
    const firstWrite = deferred<unknown>();
    mocks.invoke
      .mockReturnValueOnce(firstWrite.promise)
      .mockResolvedValue(undefined);
    const { flushSessionWrites, upsertSession } = await loadStore();
    const active = upsertSession(session("s1"));
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce());
    const queued = upsertSession({ ...session("s1"), title: "latest" });
    let flushed = false;
    const flushing = flushSessionWrites().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    firstWrite.resolve(undefined);
    await Promise.all([active, queued, flushing]);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(flushed).toBe(true);
  });

  it("archives only after the final active-turn snapshot is durable", async () => {
    const firstWrite = deferred<unknown>();
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      if (command === "session_upsert" && commands.length === 1) {
        return firstWrite.promise;
      }
      return Promise.resolve({
        id: "s1",
        cwd: "/tmp/project",
        harness: "cursor",
        model: "",
        runtimeMode: "supervised",
        title: "",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const { setSessionArchived, upsertSession } = await loadStore();

    const writing = upsertSession(session("s1"));
    await vi.waitFor(() => expect(commands).toEqual(["session_upsert"]));
    const finalSnapshot = upsertSession({
      ...session("s1"),
      blocks: [
        { id: "user", role: "user", text: "hello" },
        { id: "assistant", role: "assistant", text: "final buffered output" },
      ],
    });
    const archiving = setSessionArchived("s1", true);

    expect(commands).toEqual(["session_upsert"]);
    firstWrite.resolve({
      id: "s1",
      cwd: "/tmp/project",
      harness: "cursor",
      model: "",
      runtimeMode: "supervised",
      title: "",
      createdAt: 1,
      updatedAt: 1,
    });
    await Promise.all([writing, finalSnapshot, archiving]);

    expect(commands).toEqual([
      "session_upsert",
      "session_upsert",
      "session_set_archived",
    ]);
    expect(mocks.invoke.mock.calls[1]?.[1]).toMatchObject({
      session: {
        blocks: [{ text: "hello" }, { text: "final buffered output" }],
      },
    });
  });

  it("hydrates authoritative native tombstones before accepting stale snapshots", async () => {
    mocks.invoke.mockImplementation((command: string) =>
      Promise.resolve(command === "session_is_deleted" ? true : undefined),
    );
    const store = await loadStore();

    await store.hydrateNativeDeletedSessions(["deleted-elsewhere"]);

    expect(store.isSessionDeleted("deleted-elsewhere")).toBe(true);
    await expect(
      store.upsertSession(session("deleted-elsewhere")),
    ).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("session_is_deleted", {
      sessionId: "deleted-elsewhere",
    });
  });

  it("remembers a native tombstone returned by a racing upsert", async () => {
    mocks.invoke.mockResolvedValue(null);
    const store = await loadStore();

    await expect(store.upsertSession(session("raced"))).resolves.toBeNull();
    expect(store.isSessionDeleted("raced")).toBe(true);
    await expect(store.upsertSession(session("raced"))).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it("records hard-delete tombstones but not draft-record cleanup", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    const store = await loadStore();

    await store.deleteSession("hard");
    await store.discardDraftSessionRecord("draft");

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "session_delete", {
      sessionId: "hard",
      imagePaths: [],
      recordTombstone: true,
    });
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "session_delete", {
      sessionId: "draft",
      imagePaths: [],
      recordTombstone: false,
    });
    expect(store.isSessionDeleted("hard")).toBe(true);
    expect(store.isSessionDeleted("draft")).toBe(false);
  });

  it("drains pre-relocation writes and holds later writes until relocation commits", async () => {
    const firstWrite = deferred<unknown>();
    const relocation = deferred<number>();
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      if (command === "session_upsert" && commands.length === 1)
        return firstWrite.promise;
      if (command === "project_relocate") return relocation.promise;
      return Promise.resolve(undefined);
    });
    const { rebaseProjectSessions, upsertSession } = await loadStore();

    const first = upsertSession(session("s1"));
    await vi.waitFor(() => expect(commands).toEqual(["session_upsert"]));
    const second = upsertSession(session("s2"));
    const moving = rebaseProjectSessions("/old", "/new");
    const late = upsertSession(session("s3"));

    await vi.waitFor(() =>
      expect(commands).toEqual(["session_upsert", "session_upsert"]),
    );
    firstWrite.resolve(undefined);
    await vi.waitFor(() =>
      expect(commands).toEqual([
        "session_upsert",
        "session_upsert",
        "project_relocate",
      ]),
    );
    expect(
      commands.filter((command) => command === "session_upsert"),
    ).toHaveLength(2);
    relocation.resolve(2);
    await Promise.all([first, second, moving, late]);

    expect(commands).toEqual([
      "session_upsert",
      "session_upsert",
      "project_relocate",
      "session_upsert",
    ]);
  });

  it("releases queued writes when project relocation fails", async () => {
    const error = new Error("relocation failed");
    const commands: string[] = [];
    mocks.invoke.mockImplementation((command: string) => {
      commands.push(command);
      return command === "project_relocate"
        ? Promise.reject(error)
        : Promise.resolve(undefined);
    });
    const { rebaseProjectSessions, upsertSession } = await loadStore();

    const moving = rebaseProjectSessions("/old", "/new");
    const late = upsertSession(session("s1"));

    await expect(moving).rejects.toBe(error);
    await expect(late).resolves.toBeNull();
    expect(commands).toEqual(["project_relocate", "session_upsert"]);
  });
});
