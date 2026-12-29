(() => {
  if (window !== window.top) return;
  const steps = [];
  const record = (event) => {
    if (!event.isTrusted || steps.length >= 64 || !(event.target instanceof Element)) return;
    let node = event.target;
    if (node.closest('[type=password],[type=hidden],[type=file],[autocomplete*=password],[autocomplete*=cc-],[autocomplete=one-time-code]')) return;
    if (event.type === "click") node = node.closest("button,a,[role=button],label") || node;
    const path = [];
    while (node && path.length < 18 && node !== document.body) {
      if (!/^[a-z][a-z0-9-]{0,30}$/.test(node.localName)) return;
      let index = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling)
        if (prev.localName === node.localName) index++;
      path.unshift(node.localName + ":nth-of-type(" + index + ")");
      node = node.parentElement;
    }
    if (path.length) steps.push({ action: event.type === "click" ? "click" : "type", target: path.join(">") });
  };
  addEventListener("click", record, true);
  addEventListener("change", record, true);
  Object.defineProperty(window, "__crewDrain", { value: () => steps.splice(0) });
})();
