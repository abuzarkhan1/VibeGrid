import { inspectHarnessBinary } from "./child";
import type { HarnessId } from "../../../features/sessions/model/session";

type Probe = (harness: HarnessId) => Promise<string | undefined>;

/**
 * One `--version` probe per harness per app run. Every split pane showing the
 * same agent reads the same entry, and a failed probe is remembered so an
 * unavailable CLI is not spawned again on each mount.
 */
export function createHarnessVersionCache(probe: Probe) {
  const versions = new Map<HarnessId, string>();
  const unavailable = new Set<HarnessId>();
  const pending = new Map<HarnessId, Promise<void>>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const cached = (harness: HarnessId) => versions.get(harness);

  const ensure = (harness: HarnessId): Promise<void> => {
    if (versions.has(harness) || unavailable.has(harness)) {
      return Promise.resolve();
    }
    const running = pending.get(harness);
    if (running) return running;
    const task = probe(harness)
      .then((version) => {
        const token = /\d+(?:\.\d+)+/.exec(version ?? "")?.[0];
        if (token) versions.set(harness, token);
        else unavailable.add(harness);
      })
      .catch(() => {
        unavailable.add(harness);
      })
      .finally(() => {
        pending.delete(harness);
        notify();
      });
    pending.set(harness, task);
    return task;
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { cached, ensure, subscribe };
}

export const harnessVersions = createHarnessVersionCache(async (harness) => {
  const inspected = await inspectHarnessBinary(harness);
  return inspected.version;
});
