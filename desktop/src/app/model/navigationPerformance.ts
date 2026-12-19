const enabled =
  typeof localStorage !== "undefined" &&
  localStorage.getItem("vibegrid.measureNavigation") === "1";
let pending: { id: string; start: number } | undefined;
let frame = 0;

export function beginTabSwitch(id: string) {
  if (!enabled) return;
  pending = { id, start: performance.now() };
  cancelAnimationFrame(frame);
}

export function commitTabSwitch(id: string) {
  if (!enabled || pending?.id !== id) return;
  const sample = pending;
  const commit = performance.now();
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      if (pending !== sample) return;
      pending = undefined;
      if (performance.getEntriesByName("vibegrid:tab-switch").length >= 100)
        performance.clearMeasures("vibegrid:tab-switch");
      performance.measure("vibegrid:tab-switch", {
        start: sample.start,
        end: performance.now(),
        detail: { commitMs: commit - sample.start },
      });
    });
  });
}
