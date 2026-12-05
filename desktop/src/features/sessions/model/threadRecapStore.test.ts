// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { THREAD_RECAP_STORAGE_KEY } from "./threadRecap";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});

async function store() {
  return import("./threadRecapStore");
}

function seed(sessionId: string, text: string) {
  localStorage.setItem(
    THREAD_RECAP_STORAGE_KEY,
    JSON.stringify({
      [sessionId]: {
        text,
        coveredBlockId: "a1",
        sourceSignature: "sig-1",
        updatedAt: 5,
      },
    }),
  );
}

it("hydrates a persisted recap as idle", async () => {
  seed("s1", "Persisted recap");
  const recapStore = await store();

  expect(recapStore.getThreadRecap("s1")).toEqual({
    text: "Persisted recap",
    coveredBlockId: "a1",
    sourceSignature: "sig-1",
    status: "idle",
    updatedAt: 5,
  });
  expect(recapStore.getThreadRecap("s2").text).toBeNull();
});

it("moves a generation from pending to ready and persists it", async () => {
  const recapStore = await store();

  expect(recapStore.beginThreadRecap("s1", "sig-2")).toBe(true);
  expect(recapStore.beginThreadRecap("s1", "sig-2")).toBe(false);
  expect(recapStore.getThreadRecap("s1").status).toBe("pending");

  recapStore.completeThreadRecap("s1", {
    text: "Fresh recap",
    coveredBlockId: "a9",
    sourceSignature: "sig-2",
    updatedAt: 9,
  });

  expect(recapStore.getThreadRecap("s1")).toMatchObject({
    text: "Fresh recap",
    sourceSignature: "sig-2",
    status: "idle",
    updatedAt: 9,
  });
  expect(recapStore.getThreadRecap("s1").text).toBe("Fresh recap");
  expect(recapStore.inFlightRecapSignature("s1")).toBeNull();
  expect(
    JSON.parse(localStorage.getItem(THREAD_RECAP_STORAGE_KEY) ?? "{}").s1.text,
  ).toBe("Fresh recap");
});

it("remembers a failed signature so the same material is not retried", async () => {
  const recapStore = await store();

  recapStore.beginThreadRecap("s1", "sig-3");
  recapStore.failThreadRecap("s1", "sig-3");

  expect(recapStore.getThreadRecap("s1").status).toBe("error");
  expect(recapStore.failedRecapSignature("s1")).toBe("sig-3");
  expect(recapStore.inFlightRecapSignature("s1")).toBeNull();
});

it("notifies subscribers and keeps snapshots stable between changes", async () => {
  const recapStore = await store();
  const listener = vi.fn();
  const unsubscribe = recapStore.subscribeThreadRecaps(listener);
  const before = recapStore.getThreadRecap("s1");

  expect(recapStore.getThreadRecap("s1")).toBe(before);

  recapStore.beginThreadRecap("s1", "sig-4");
  expect(listener).toHaveBeenCalledTimes(1);
  expect(recapStore.getThreadRecap("s1")).not.toBe(before);

  unsubscribe();
  recapStore.failThreadRecap("s1", "sig-4");
  expect(listener).toHaveBeenCalledTimes(1);
});
