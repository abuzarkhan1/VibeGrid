(() => {
  const { screens, links, start, review } = JSON.parse(
    document.getElementById("project").textContent,
  );
  const stage = document.querySelector("main");
  const back = document.querySelector("#back");
  const trail = [];
  const enabled = (l) => {
    if (!l.when) return true;
    const [key, val] = l.when.split("=");
    const match = [...trail]
      .reverse()
      .find((step) => step.assign?.split("=")[0] === key);
    return match?.assign.split("=")[1] === val;
  };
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
            l.trigger === trigger &&
            enabled(l),
        );
        if (!options.length) continue;
        options.sort((a, b) => Number(!!b.when) - Number(!!a.when));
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
    root.addEventListener(
      "scroll",
      (e) => {
        if (
          e.target.scrollTop + e.target.clientHeight >=
          e.target.scrollHeight - 2
        )
          fire(e, "Scroll end");
      },
      true,
    );
    let point;
    root.addEventListener("pointerdown", (e) => {
      point = e;
    });
    root.addEventListener("pointerup", (e) => {
      if (
        point &&
        Math.hypot(e.clientX - point.clientX, e.clientY - point.clientY) > 12
      ) {
        const dx = e.clientX - point.clientX;
        const trigger = dx < 0 ? "Swipe left" : "Swipe right";
        if (
          Math.abs(dx) > 40 &&
          Math.abs(dx) > Math.abs(e.clientY - point.clientY) &&
          routes.some((l) => l.trigger === trigger && enabled(l))
        )
          fire(e, trigger);
        else fire(e, "Drag");
      }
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
    const previous = new Map();
    if (link?.motion === "Smart" && !motions.matches && active) {
      for (const n of view(active).shadowRoot.querySelectorAll(
        "[data-vc-layer]",
      ))
        previous.set(
          n.dataset.name || n.dataset.vcLayer,
          n.getBoundingClientRect(),
        );
    }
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
    if (previous.size) {
      let i = 0;
      const scale = host.getBoundingClientRect().width / active.width || 1;
      for (const node of host.shadowRoot.querySelectorAll("[data-vc-layer]")) {
        const old = previous.get(node.dataset.name || node.dataset.vcLayer);
        if (!old) continue;
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        node.animate(
          [
            {
              translate:
                (old.left - r.left) / scale +
                "px " +
                (old.top - r.top) / scale +
                "px",
              scale: old.width / r.width + " " + old.height / r.height,
              transformOrigin: "0 0",
            },
            { translate: "0 0", scale: "1", transformOrigin: "0 0" },
          ],
          {
            duration: link.duration ?? 210,
            easing: link.easing ?? "ease-out",
            delay: Math.min(i++, 10) * (link.stagger || 0),
            fill: "backwards",
          },
        );
      }
    } else if (link && link.motion !== "Instant" && !motions.matches)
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
    for (const node of host.shadowRoot.querySelectorAll("[data-vc-layer]")) {
      for (const a of node.getAnimations())
        if (a.id === "canvas-track") a.cancel();
      if (motions.matches) continue;
      const t = link?.tracks?.find((t) => t.layer === node.dataset.vcLayer);
      if (t)
        node.animate(
          t.keys.map((k) => ({
            offset: k.offset,
            opacity: k.opacity,
            translate: k.x + "px " + k.y + "px",
            scale: String(k.scale),
            rotate: k.rotate + "deg",
          })),
          {
            id: "canvas-track",
            duration: t.duration,
            delay: t.start,
            easing: t.easing,
            fill: "both",
          },
        );
    }
    const next = links.find(
      (l) =>
        (l.from === active.id || l.from === active.source) &&
        l.trigger === "After delay" &&
        enabled(l),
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
