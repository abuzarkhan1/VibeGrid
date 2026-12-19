let tail: Promise<void> = Promise.resolve();

export function withShortcutTransaction<T>(
  action: () => Promise<T> | T,
): Promise<T> {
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
