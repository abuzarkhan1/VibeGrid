export function startSignatureMotion() {
  const root = document.documentElement;
  const quiet = matchMedia(
    "(prefers-reduced-motion: reduce), (forced-colors: active), (prefers-contrast: more)",
  );
  const playing = new Map<Element, Animation>();
  const pending = new Map<boolean, IntersectionObserver>();
  const markers = new Map<boolean, HTMLElement>();
  function stop() {
    for (const entry of pending.values()) entry.disconnect();
    pending.clear();
    for (const marker of markers.values()) marker.remove();
    markers.clear();
    for (const animation of playing.values()) animation.cancel();
    playing.clear();
  }
  function sync() {
    root.toggleAttribute(
      "data-signature-paused",
      document.hidden || !document.hasFocus(),
    );
    stop();
  }
  function play(el: Element, frames: Keyframe[], duration: number) {
    playing.get(el)?.cancel();
    const animation = el.animate(frames, {
      duration,
      easing: "cubic-bezier(.22,1,.36,1)",
    });
    playing.set(el, animation);
    animation.onfinish = animation.oncancel = () => {
      if (playing.get(el) === animation) playing.delete(el);
    };
  }
  const observer = new MutationObserver((records) => {
    if (
      quiet.matches ||
      root.matches(
        '[data-motion="reduced"],[data-signature-paused],[data-signature-opaque]',
      )
    )
      return stop();
    for (const { target, attributeName, oldValue } of records) {
      if (
        !(target instanceof HTMLElement) ||
        !target.isConnected ||
        !target.animate
      )
        continue;
      if (
        attributeName === "data-step-state" &&
        oldValue === "running" &&
        target.dataset.stepState === "settled"
      ) {
        play(
          target,
          ["accent", "state-done", "state-done"].map((color, i) => ({
            boxShadow:
              "inset " + (i === 2 ? 0 : 2) + "px 0 var(--color-" + color + ")",
          })),
          460,
        );
      }
      const tab = attributeName === "data-title-tab-active";
      if (!tab && attributeName !== "aria-current") continue;
      if (
        !target.matches(
          tab
            ? "[data-title-tab-active]"
            : '.rail-row[aria-current="true"], .rail-row [aria-current="true"]',
        )
      )
        continue;
      const previous = records.find(
        (r) =>
          r.attributeName === attributeName &&
          r.oldValue === "true" &&
          r.target !== target,
      )?.target;
      if (!(previous instanceof HTMLElement) || !previous.isConnected) continue;
      if (typeof IntersectionObserver === "undefined") continue;
      pending.get(tab)?.disconnect();
      const markerType = tab ? "tab" : "rail";
      const previousMarker = markers.get(tab);
      if (previousMarker) playing.get(previousMarker)?.cancel();
      const positions = new IntersectionObserver((entries) => {
        positions.disconnect();
        if (pending.get(tab) !== positions) return;
        pending.delete(tab);
        const a = entries.find(
          (entry) => entry.target === previous && entry.isIntersecting,
        )?.boundingClientRect;
        const b = entries.find(
          (entry) => entry.target === target && entry.isIntersecting,
        )?.boundingClientRect;
        if (!a || !b || !a.width || !b.width || !target.isConnected) return;
        const delta = tab ? a.x - b.x : a.y - b.y;
        if (!delta || Math.abs(delta) > 400) return;
        const marker = document.createElement("div");
        marker.setAttribute("aria-hidden", "true");
        marker.dataset.signatureMarker = markerType;
        Object.assign(marker.style, {
          left: b.x + "px",
          top: (tab ? b.bottom - 2 : b.y) + "px",
          width: (tab ? b.width : 2) + "px",
          height: (tab ? 2 : b.height) + "px",
        });
        document.body.append(marker);
        markers.set(tab, marker);
        play(
          marker,
          [
            { transform: `translate${tab ? "X" : "Y"}(${delta}px)` },
            { transform: "none", opacity: 0 },
          ],
          200,
        );
        const remove = () => {
          if (markers.get(tab) === marker) markers.delete(tab);
          marker.remove();
        };
        void playing.get(marker)!.finished.then(remove, remove);
      });
      pending.set(tab, positions);
      positions.observe(previous);
      positions.observe(target);
    }
  });
  observer.observe(root, {
    subtree: true,
    attributeOldValue: true,
    attributeFilter: [
      "data-step-state",
      "aria-current",
      "data-title-tab-active",
      "data-motion",
      "data-signature-opaque",
    ],
  });
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("blur", sync);
  quiet.addEventListener("change", sync);
  sync();
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("focus", sync);
    window.removeEventListener("blur", sync);
    quiet.removeEventListener("change", sync);
    root.removeAttribute("data-signature-paused");
    stop();
  };
}
