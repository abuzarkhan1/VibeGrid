// This script runs offline in the exported HTML. Designs supply data only.
(() => {
  const { screens, links, start, review } = JSON.parse(
    document.getElementById("project").textContent,
  );
  const stage = document.querySelector("main");
  const back = document.querySelector("#back");
  const trail = [];
  const views = new Map();
  const motions = matchMedia("(prefers-reduced-motion: reduce)");
  let active, timer;
  function sizeFor(id) {
    const candidates = screens.filter((s) => s.id === id || s.source === id);
    return candidates.sort(
      (a, b) =>
        Math.abs(stage.clientWidth - a.width) -
        Math.abs(stage.clientWidth - b.width),
    )[0];
  }
  function view(screen) {
    if (views.has(screen.id)) return views.get(screen.id);
    const host = document.createElement("section");
    host.setAttribute("aria-label", screen.title);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = screen.html;
    const routes = links
      .filter((l) => l.from === screen.id)
      .concat(links.filter((l) => l.from === screen.source));
    for (const el of root.querySelectorAll("[data-vc-layer]")) {
      const actions = routes.filter((l) => l.layer === el.dataset.vcLayer);
      if (actions.some((l) => l.trigger === "Click" || l.trigger === "Enter")) {
        if (el.tabIndex < 0) el.tabIndex = 0;
        el.style.cursor = "pointer";
      }
    }
    function fire(e, trigger) {
      if (host.inert) return;
      for (const el of e.composedPath()) {
        if (!(el instanceof Element)) continue;
        if (el.matches(':disabled,[aria-disabled="true"]')) return;
        const options = routes.filter(
          (l) =>
            l.layer === el.getAttribute("data-vc-layer") &&
            l.trigger === trigger,
        );
        const condition = root.querySelector(":invalid") ? "Invalid" : "Valid";
        const route =
          options.find((l) => l.condition === condition) ||
          options.find((l) => !l.condition || l.condition === "Always");
        if (route) {
          e.preventDefault();
          go(route);
          return;
        }
      }
    }
    root.addEventListener("submit", (e) => e.preventDefault());
    root.addEventListener("click", (e) => fire(e, "Click"));
    root.addEventListener("mouseover", (e) => fire(e, "Hover"));
    root.addEventListener("focusin", (e) => fire(e, "Focus"));
    root.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      fire(e, "Enter");
      if (
        !e.defaultPrevented &&
        !e.target.matches("input,select,textarea,button,a")
      )
        fire(e, "Click");
    });
    let point;
    root.addEventListener("pointerdown", (e) => {
      point = e;
    });
    root.addEventListener("pointerup", (e) => {
      if (
        point &&
        Math.hypot(e.clientX - point.clientX, e.clientY - point.clientY) > 12
      )
        fire(e, "Drag");
      point = null;
    });
    views.set(screen.id, host);
    return host;
  }
  function place(screen, drawer) {
    const host = view(screen);
    const scale = Math.min(
      stage.clientWidth / screen.width,
      stage.clientHeight / screen.height,
      1,
    );
    host.style.width = screen.width + "px";
    host.style.height = screen.height + "px";
    host.style.transform = "scale(" + scale + ")";
    host.style.left =
      (stage.clientWidth - screen.width * scale) * (drawer ? 1 : 0.5) + "px";
    host.style.top = (stage.clientHeight - screen.height * scale) / 2 + "px";
  }
  function layout() {
    for (const el of stage.children)
      place(
        screens.find((s) => views.get(s.id) === el),
        el.dataset.drawer === "true",
      );
  }
  function go(link) {
    if (sizeFor(link.to).id === active.id) return;
    if (trail.length === 100) trail.shift();
    trail.push(link);
    show();
  }
  function show() {
    clearTimeout(timer);
    const link = trail.at(-1);
    active = sizeFor(link?.to || start);
    document.title = active.title;
    back.disabled = !link;
    const host = view(active);
    host.inert = false;
    host.dataset.drawer = String(link?.motion === "Drawer");
    if (["Drawer", "Overlay"].includes(link?.motion)) {
      const base = view(sizeFor(link.from));
      base.inert = true;
      stage.replaceChildren(base, host);
    } else stage.replaceChildren(host);
    layout();
    if (link && link.motion !== "Instant" && !motions.matches)
      host.animate(
        [
          {
            opacity: 0,
            translate:
              link.motion === "Slide"
                ? "24px"
                : link.motion === "Drawer"
                  ? "100%"
                  : "0",
          },
          { opacity: 1, translate: "0" },
        ],
        { duration: link.duration ?? 210, easing: link.easing ?? "ease-out" },
      );
    const next = links.find(
      (l) =>
        (l.from === active.id || l.from === active.source) &&
        l.trigger === "After delay",
    );
    if (next)
      timer = setTimeout(() => go(next), Math.max(250, next.delay ?? 1200));
  }
  back.onclick = () => {
    trail.pop();
    show();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && trail.length) back.click();
  });
  window.addEventListener("resize", () => {
    if (sizeFor(trail.at(-1)?.to || start).id !== active.id) show();
    else layout();
  });
  if (review) {
    const comment = document.createElement("button");
    comment.style.left = "auto";
    comment.style.right = "12px";
    comment.textContent = "Leave feedback";
    document.body.append(comment);
    const notes = [];
    comment.onclick = () => {
      const text = prompt("Feedback for " + active.title)?.trim();
      if (!text) return;
      notes.push({
        id: active.id,
        revision: active.revision,
        text: text.slice(0, 1000),
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify({ version: 1, notes })], {
          type: "application/json",
        }),
      );
      a.download = "canvas-feedback.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
  }
  show();
})();
