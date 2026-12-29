(() => {
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ||
    !/^https?:$/.test(location.protocol)
  )
    return null;
  if (!document.body || document.readyState === "loading") return null;
  const sandbox = document.createElement("main");
  const allowed = new Set(
    "a article aside button div footer form h1 h2 h3 h4 header label li main nav ol p section span strong table tbody td th thead tr ul".split(
      " ",
    ),
  );
  const props =
    "color background-color font-family font-size font-weight line-height letter-spacing text-align text-decoration padding border border-radius box-shadow opacity white-space".split(
      " ",
    );
  let count = 0,
    omitted = 0;
  const width = Math.min(4096, innerWidth),
    height = Math.min(4096, innerHeight);
  function visit(el, parent, x, y, depth) {
    if (depth > 24 || count >= 650) {
      omitted++;
      return;
    }
    if (
      el.matches(
        "script,style,iframe,object,noscript,template,textarea,[contenteditable],[data-private],input[type=password],input[type=hidden]",
      )
    )
      return;
    const r = el.getBoundingClientRect(),
      cs = getComputedStyle(el);
    if (
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      cs.opacity === "0"
    )
      return;
    if (
      !r.width ||
      !r.height ||
      r.right < 0 ||
      r.bottom < 0 ||
      r.left >= width ||
      r.top >= height
    ) {
      for (const child of el.children) visit(child, parent, x, y, depth + 1);
      return;
    }
    count++;
    const tag = el.localName;
    const copy = document.createElement(allowed.has(tag) ? tag : "div");
    copy.setAttribute(
      "data-name",
      (el.getAttribute("data-name") || el.id || tag).slice(0, 70),
    );
    for (const name of props) {
      const v = cs.getPropertyValue(name);
      if (
        !v ||
        v === "none" ||
        v === "normal" ||
        v.startsWith("0px none") ||
        v.startsWith("none solid") ||
        (name === "background-color" && v === "rgba(0, 0, 0, 0)") ||
        (name === "opacity" && v === "1") ||
        (["padding", "border-radius"].includes(name) && v === "0px")
      )
        continue;
      copy.style.setProperty(name, v);
    }
    Object.assign(copy.style, {
      position: "absolute",
      boxSizing: "border-box",
      margin: "0",
      left: r.left - x + "px",
      top: r.top - y + "px",
      width: r.width + "px",
      height: r.height + "px",
    });
    if (tag === "img") copy.textContent = el.alt.slice(0, 80);
    if (tag === "input") copy.textContent = el.placeholder.slice(0, 80);
    for (const node of el.childNodes) {
      if (node.nodeType === 3) copy.append(node.textContent.slice(0, 1200));
      else if (node.nodeType === 1)
        visit(
          node,
          copy,
          r.left + el.clientLeft,
          r.top + el.clientTop,
          depth + 1,
        );
    }
    parent.append(copy);
  }
  visit(document.body, sandbox, 0, 0, 0);
  if (!count || !document.body.children.length) return null;
  return JSON.stringify({
    html: sandbox.innerHTML,
    width,
    height,
    omitted,
    title: document.title.slice(0, 80),
    origin: location.origin,
  });
})();
