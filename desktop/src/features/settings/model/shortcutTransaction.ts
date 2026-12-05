/** Serialize shortcut changes across editors, including failed transactions. */
let tail: Promise<void> = Promise.resolve();

export function withShortcutTransaction<T>(
  action: () => Promise<T> | T,
): Promise<T> {
  // Web Locks coordinates same-origin app windows; the local queue also covers
  // runtimes without Web Locks and ensures failures never poison later saves.
  const run = () =>
    typeof navigator !== "undefined" && navigator.locks
      ? navigator.locks.request("vibegrid:shortcut-updates", action)
      : action();
  const result = tail.then(run);
  tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
