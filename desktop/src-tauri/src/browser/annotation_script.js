// FILE: annotation_script.js
// Purpose: In-page element picker for user annotations. Injected through eval,
//          so it self-installs into a shadow-DOM overlay and exposes a tiny
//          window.__vibeAnnotations API (start/stop/collect) that the pane
//          chrome drives: hover an outline, click to select, write a comment,
//          commit — collected later over eval_json, never through page IPC.
// Layer: Browser pane (page script)

(function () {
  "use strict";

  var HOST_ID = "vibegrid-browser-annotations";
  var MAX_TEXT = 280;
  var MAX_COMMENT = 4000;
  var MAX_SELECTOR = 1024;

  if (window.__vibeAnnotations) return;

  var state = {
    active: false,
    host: null,
    root: null,
    outline: null,
    card: null,
    buffer: [],
    markers: [],
    lastHit: null,
    onMouseMove: null,
    onClick: null,
    onKey: null,
    onScroll: null,
  };

  function fnv1a64(input) {
    // Proper 64-bit FNV-1a over the structural path; 32-bit JS numbers lose
    // the low bits once products exceed 2^53, so this uses BigInt like the
    // reference preload does.
    var h = 0xcbf29ce484222325n;
    for (var i = 0; i < input.length; i += 1) {
      h ^= BigInt(input.charCodeAt(i));
      h = BigInt.asUintN(64, h * 0x100000001b3n);
    }
    return h.toString(16).padStart(16, "0");
  }

  function structuralPath(element) {
    var parts = [];
    var node = element;
    var depth = 0;
    while (node && node.nodeType === 1 && depth < 16) {
      var tag = node.tagName.toLowerCase();
      var sameTag = 1;
      var sibling = node;
      while ((sibling = sibling.previousElementSibling)) {
        if (sibling.tagName === node.tagName) sameTag += 1;
      }
      parts.unshift(tag + ":" + sameTag);
      node = node.parentElement;
      depth += 1;
    }
    return parts.join("|");
  }

  function uniqueSelector(element) {
    if (element.id) {
      var byId = null;
      try {
        byId = document.querySelectorAll("#" + CSS.escape(element.id));
      } catch (error) {
        byId = null;
      }
      if (byId && byId.length === 1) return "#" + CSS.escape(element.id);
    }
    var segments = [];
    var node = element;
    var depth = 0;
    while (node && node.nodeType === 1 && depth < 12) {
      var selector = node.tagName.toLowerCase();
      if (node.id) {
        segments.unshift(selector + "#" + CSS.escape(node.id));
        break;
      }
      var parent = node.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(
          parent.children,
          function (child) {
            return child.tagName === node.tagName;
          },
        );
        if (siblings.length > 1) {
          selector += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
        }
        segments.unshift(selector);
        node = parent;
        depth += 1;
      } else {
        segments.unshift(selector);
        break;
      }
    }
    var built = segments.join(" > ");
    // A truncated selector can cut mid-token and stop resolving; refuse it
    // (empty selector projects no marker) rather than hand back an invalid
    // badge key, the way the reference drops the commit.
    return built.length <= MAX_SELECTOR ? built : "";
  }

  function explicitRole(element) {
    var role = element.getAttribute && element.getAttribute("role");
    if (role) return role;
    var tag = element.tagName.toLowerCase();
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "button" || tag === "summary" || tag === "details") return "button";
    if (tag === "input") {
      var type = (element.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      return "textbox";
    }
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "img") return "img";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "nav") return "navigation";
    if (tag === "main") return "main";
    return tag;
  }

  function accessibleName(element) {
    var label =
      element.getAttribute("aria-label") ||
      (element.getAttribute("aria-labelledby")
        ? document.getElementById(element.getAttribute("aria-labelledby"))
        : null)
      || element.getAttribute("placeholder") ||
      element.getAttribute("alt") ||
      element.getAttribute("title");
    if (label) return label.trim().slice(0, MAX_TEXT);
    var text = (element.innerText || "").trim().replace(/\s+/g, " ");
    return text.slice(0, MAX_TEXT);
  }

  function isSensitive(element) {
    if (!element.matches) return false;
    if (element.matches("input, textarea, select, option")) return true;
    if (element.isContentEditable) return true;
    var autocomplete = element.getAttribute && element.getAttribute("autocomplete");
    if (autocomplete && /(?:password|cc-|card)/i.test(autocomplete)) return true;
    // A form container's text can carry option labels around a password or
    // payment field, so the reference treats containers as sensitive too.
    try {
      return element.querySelector(
        "input[type='password'], [autocomplete*='cc-' i], [autocomplete*='password' i], [contenteditable]",
      ) !== null;
    } catch (error) {
      return false;
    }
  }

  function describe(element) {
    var sensitive = isSensitive(element);
    return {
      selector: uniqueSelector(element),
      tag: element.tagName.toLowerCase(),
      role: explicitRole(element),
      name: sensitive ? null : accessibleName(element),
      text: sensitive ? null : (element.innerText || "").trim().replace(/\s+/g, " ").slice(0, MAX_TEXT),
      fingerprint: "fnv1a64:" + fnv1a64(structuralPath(element) + "|" + explicitRole(element)),
    };
  }

  function ensureOverlay() {
    if (state.host && state.host.isConnected) return;
    state.host = document.createElement("div");
    state.host.setAttribute("data-vibegrid-annotations", "");
    state.host.style.cssText =
      "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646;";
    state.root = state.host.attachShadow({ mode: "closed" });
    state.root.innerHTML =
      "<style>" +
      ".vg-outline{position:fixed;pointer-events:none;border:2px solid #4c8dff;" +
      "border-radius:3px;background:rgba(76,141,255,.12);display:none;}" +
      ".vg-card{position:fixed;pointer-events:auto;width:300px;max-width:calc(100vw - 24px);" +
      "background:#1c1f26;color:#e8eef2;border:1px solid rgba(255,255,255,.14);" +
      "border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.4);display:none;" +
      "font:12px/1.45 -apple-system,'Segoe UI',sans-serif;padding:10px;}" +
      ".vg-card textarea{width:100%;box-sizing:border-box;min-height:56px;resize:vertical;" +
      "background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);" +
      "border-radius:6px;color:inherit;font:inherit;padding:6px;}" +
      ".vg-meta{color:rgba(232,238,242,.6);margin:0 0 6px;word-break:break-all;}" +
      ".vg-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:8px;}" +
      ".vg-actions button{border:0;border-radius:6px;padding:5px 10px;font:inherit;cursor:pointer;}" +
      ".vg-primary{background:#4c8dff;color:#fff;}" +
      ".vg-ghost{background:rgba(255,255,255,.08);color:#e8eef2;}" +
      ".vg-badge{position:fixed;pointer-events:auto;width:18px;height:18px;border-radius:9px;" +
      "background:#4c8dff;color:#fff;font:bold 11px/18px sans-serif;text-align:center;" +
      "box-shadow:0 2px 6px rgba(0,0,0,.35);}" +
      ".vg-note{color:rgba(232,238,242,.55);margin:6px 0 0;}" +
      "</style>" +
      '<div class="vg-outline"></div>' +
      '<div class="vg-card" role="dialog" aria-label="Annotate element">' +
      '<p class="vg-meta"></p>' +
      '<textarea placeholder="What should the agent know about this?"></textarea>' +
      '<p class="vg-note">Enter commits · Escape cancels</p>' +
      '<div class="vg-actions">' +
      '<button type="button" class="vg-ghost" data-act="cancel">Cancel</button>' +
      '<button type="button" class="vg-primary" data-act="commit">Add</button>' +
      "</div></div>";
    document.documentElement.appendChild(state.host);
    state.outline = state.root.querySelector(".vg-outline");
    state.card = state.root.querySelector(".vg-card");
    var textarea = state.root.querySelector("textarea");
    state.root.querySelector('[data-act="cancel"]').addEventListener("click", hideCard);
    state.root.querySelector('[data-act="commit"]').addEventListener("click", commitCard);
    textarea.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commitCard();
      }
    });
    renderMarkers();
  }

  function renderMarkers() {
    if (!state.root) return;
    state.root.querySelectorAll(".vg-badge").forEach(function (badge) {
      badge.remove();
    });
    state.markers.forEach(function (marker) {
      var target = null;
      try {
        target = document.querySelector(marker.selector);
      } catch (error) {
        target = null;
      }
      if (!target) return;
      var rect = target.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      var badge = document.createElement("div");
      badge.className = "vg-badge";
      badge.textContent = String(marker.index);
      badge.style.left = Math.max(0, rect.left - 8) + "px";
      badge.style.top = Math.max(0, rect.top - 8) + "px";
      badge.title = marker.comment || marker.selector;
      state.root.appendChild(badge);
    });
  }

  function moveOutline(element) {
    if (!state.outline) return;
    var rect = element.getBoundingClientRect();
    state.outline.style.display = "block";
    state.outline.style.left = rect.left - 2 + "px";
    state.outline.style.top = rect.top - 2 + "px";
    state.outline.style.width = rect.width + 4 + "px";
    state.outline.style.height = rect.height + 4 + "px";
  }

  function showCard(element) {
    ensureOverlay();
    var card = state.card;
    if (!card) return;
    state.lastHit = element;
    var info = describe(element);
    card.style.display = "block";
    var rect = element.getBoundingClientRect();
    var top = rect.bottom + 8;
    if (top + 180 > window.innerHeight) top = Math.max(8, rect.top - 190);
    card.style.left = Math.min(Math.max(8, rect.left), window.innerWidth - 312) + "px";
    card.style.top = top + "px";
    card.querySelector(".vg-meta").textContent =
      "<" + info.tag + "> " + (info.role || "") + (info.name ? " · " + info.name : "");
    var textarea = card.querySelector("textarea");
    textarea.value = "";
    textarea.focus();
  }

  function hideCard() {
    if (state.card) {
      state.card.style.display = "none";
      state.card.querySelector("textarea").value = "";
    }
    if (state.outline) state.outline.style.display = "none";
    state.lastHit = null;
  }

  function commitCard() {
    if (!state.lastHit || !state.card) return;
    var comment = state.card.querySelector("textarea").value.trim();
    if (!comment) return;
    var info = describe(state.lastHit);
    state.buffer.push({
      id: "ann_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8),
      url: String(location.pathname || "/"),
      selector: info.selector,
      tag: info.tag,
      role: info.role,
      name: info.name,
      text: info.text,
      fingerprint: info.fingerprint,
      comment: comment.slice(0, MAX_COMMENT),
      committedAt: Date.now(),
    });
    state.markers.push({
      selector: info.selector,
      comment: comment.slice(0, 80),
      index: state.markers.length + 1,
    });
    renderMarkers();
    hideCard();
  }

  function start() {
    ensureOverlay();
    if (state.active) return "ok";
    state.active = true;
    state.onMouseMove = function (event) {
      if (!state.active || state.card.style.display === "block") return;
      var target = event.target;
      if (!(target instanceof Element)) return;
      if (state.host.contains(target) || target === state.host) return;
      if (target === document.documentElement || target === document.body) {
        state.outline.style.display = "none";
        return;
      }
      moveOutline(target);
    };
    state.onClick = function (event) {
      if (!state.active) return;
      var target = event.target;
      if (!(target instanceof Element)) return;
      if (state.host.contains(target) || target === state.host) return;
      event.preventDefault();
      event.stopPropagation();
      showCard(target);
    };
    state.onKey = function (event) {
      if (!state.active) return;
      if (event.key === "Escape") {
        hideCard();
      }
    };
    state.onScroll = function () {
      renderMarkers();
    };
    document.addEventListener("mousemove", state.onMouseMove, true);
    document.addEventListener("click", state.onClick, true);
    document.addEventListener("keydown", state.onKey, true);
    window.addEventListener("scroll", state.onScroll, true);
    return "ok";
  }

  function stop() {
    state.active = false;
    hideCard();
    if (state.onMouseMove) document.removeEventListener("mousemove", state.onMouseMove, true);
    if (state.onClick) document.removeEventListener("click", state.onClick, true);
    if (state.onKey) document.removeEventListener("keydown", state.onKey, true);
    if (state.onScroll) window.removeEventListener("scroll", state.onScroll, true);
    state.onMouseMove = state.onClick = state.onKey = state.onScroll = null;
    if (state.host && state.host.isConnected) state.host.remove();
    state.host = state.root = state.outline = state.card = null;
    return "ok";
  }

  function collect() {
    var out = state.buffer;
    state.buffer = [];
    // Pathname only: query strings can carry session tokens, and this
    // envelope crosses to Rust on every poll.
    return JSON.stringify({ annotations: out, url: String(location.pathname || "") });
  }

  function project(markersJson) {
    try {
      state.markers = JSON.parse(markersJson) || [];
    } catch (error) {
      state.markers = [];
    }
    renderMarkers();
    return "ok";
  }

  window.__vibeAnnotations = {
    start: start,
    stop: stop,
    collect: collect,
    project: project,
  };
})();
