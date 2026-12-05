// Injected into a browser pane's page per tool call by tools.rs. Nothing here
// holds a token or touches Tauri IPC: it reads and drives the DOM and returns a
// JSON string, which Rust receives through `eval_with_callback`.
//
// References have the shape `e12`. A snapshot rebuilds the element list, so a
// ref whose element has left the document is reported as stale instead of
// silently clicking whatever now sits at that position.

var REF_KEY = '__vibegridRefs';

function vgState() {
  if (!window[REF_KEY]) window[REF_KEY] = { els: [] };
  return window[REF_KEY];
}

function vgText(value) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
}

function vgVisible(el) {
  if (!el.isConnected) return false;
  var rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  var style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function vgRole(el) {
  var explicit = el.getAttribute('role');
  if (explicit) return explicit;
  var tag = el.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    var type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'search') return 'searchbox';
    return 'textbox';
  }
  return '';
}

function vgLabel(el) {
  // A <label> wrapping or naming the control is its accessible name; without
  // this a plain "Search" field snapshots as an anonymous textbox.
  var labels = el.labels;
  if (labels && labels.length) {
    return vgText(labels[0].innerText || labels[0].textContent);
  }
  return '';
}

function vgName(el) {
  return vgText(
    el.getAttribute('aria-label') ||
      el.getAttribute('alt') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      vgLabel(el) ||
      el.innerText ||
      el.textContent ||
      el.getAttribute('value') ||
      el.value ||
      ''
  );
}

var VG_INTERACTIVE =
  'a[href],button,input,select,textarea,[role=button],[role=link],[role=checkbox],' +
  '[role=radio],[role=tab],[role=menuitem],[role=switch],[contenteditable=""],' +
  '[contenteditable=true],[onclick]';

function vgAssign(el) {
  var state = vgState();
  state.els.push(el);
  var ref = 'e' + state.els.length;
  el.setAttribute('data-vibegrid-ref', ref);
  return ref;
}

function vgResolve(ref) {
  var state = vgState();
  var index = parseInt(String(ref).replace(/^e/, ''), 10);
  if (!index || index < 1 || index > state.els.length) return null;
  var el = state.els[index - 1];
  if (!el || !el.isConnected) return null;
  if (el.getAttribute('data-vibegrid-ref') !== String(ref)) return null;
  return el;
}

function vgDescribe(ref, el) {
  var role = vgRole(el);
  var name = vgName(el);
  var line = '[ref=' + ref + ']' + (role ? ' ' + role : '');
  if (name) line += ' "' + name.slice(0, 160) + '"';
  var tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea') {
    var value = vgText(el.value);
    if (value) line += ' value="' + value.slice(0, 120) + '"';
    if (el.type === 'checkbox' || el.type === 'radio') {
      line += el.checked ? ' checked' : ' unchecked';
    }
    if (el.disabled) line += ' disabled';
  }
  if (tag === 'select') {
    var chosen = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
    if (chosen) line += ' value="' + vgText(chosen.text).slice(0, 80) + '"';
  }
  if (el.disabled) line += ' disabled';
  return line;
}

function vgSnapshot() {
  var state = vgState();
  // Every element from the previous snapshot is retired before the new one, so
  // a ref always names something this snapshot actually saw.
  for (var i = 0; i < state.els.length; i++) {
    if (state.els[i] && state.els[i].removeAttribute) {
      state.els[i].removeAttribute('data-vibegrid-ref');
    }
  }
  state.els = [];

  var lines = [];
  var used = 0;
  var cap = 30000;

  function push(line) {
    if (used + line.length + 1 > cap) return false;
    lines.push(line);
    used += line.length + 1;
    return true;
  }

  var interactive = document.querySelectorAll(VG_INTERACTIVE);
  var seen = new Set();
  for (var j = 0; j < interactive.length; j++) {
    var el = interactive[j];
    if (seen.has(el) || !vgVisible(el)) continue;
    seen.add(el);
    var ref = vgAssign(el);
    if (!push(vgDescribe(ref, el))) return vgFinish(lines, true);
  }

  var readable = document.querySelectorAll('h1,h2,h3,h4,p,li,td,th,label,figcaption');
  for (var k = 0; k < readable.length; k++) {
    var node = readable[k];
    if (seen.has(node) || !vgVisible(node)) continue;
    if (node.querySelector(VG_INTERACTIVE)) continue;
    var text = vgText(node.innerText || node.textContent);
    if (!text) continue;
    seen.add(node);
    var tag = node.tagName.toLowerCase();
    if (!push(tag + ' "' + text.slice(0, 200) + '"')) {
      return vgFinish(lines, true);
    }
  }

  return vgFinish(lines, false);
}

function vgFinish(lines, truncated) {
  return {
    url: location.href,
    title: document.title,
    tree: lines.join('\n') + (truncated ? '\n[truncated]' : ''),
  };
}

function vgClick(el) {
  el.scrollIntoView({ block: 'center', inline: 'center' });
  if (typeof el.focus === 'function') el.focus();
  el.click();
  return { ok: true, url: location.href };
}

function vgSetValue(el, text) {
  if (el.isContentEditable) {
    el.focus();
    el.textContent = text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    return true;
  }
  var proto =
    el.tagName.toLowerCase() === 'textarea'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (typeof el.focus === 'function') el.focus();
  // React and friends listen to the native setter's change, so the plain
  // assignment path is only the fallback.
  if (descriptor && descriptor.set) descriptor.set.call(el, text);
  else el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function vgSubmit(el) {
  var form = el.form || (el.closest ? el.closest('form') : null);
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  if (form && typeof form.requestSubmit === 'function') {
    try {
      form.requestSubmit();
      return true;
    } catch (error) {
      return false;
    }
  }
  return false;
}

function vgScrollFor(key) {
  var page = window.innerHeight * 0.9;
  if (key === 'PageDown') window.scrollBy(0, page);
  else if (key === 'PageUp') window.scrollBy(0, -page);
  else if (key === 'ArrowDown') window.scrollBy(0, 40);
  else if (key === 'ArrowUp') window.scrollBy(0, -40);
  else if (key === 'Home') window.scrollTo(0, 0);
  else if (key === 'End') window.scrollTo(0, document.body.scrollHeight);
}

function __vgRun(tool, args) {
  try {
    if (tool === 'snapshot') {
      return JSON.stringify(vgSnapshot());
    }

    if (tool === 'navigate') {
      var target = String(args.url || '');
      if (!target) return JSON.stringify({ error: 'browser_navigate needs a url' });
      location.href = target;
      return JSON.stringify({ url: target, title: document.title });
    }

    if (tool === 'back' || tool === 'forward' || tool === 'reload') {
      // The pane's chrome follows `vibegrid://browser-pane-state`, so the URL
      // in this answer is just the pre-navigation snapshot.
      if (tool === 'reload') location.reload();
      else if (tool === 'back') history.back();
      else history.forward();
      return JSON.stringify({ ok: true, url: location.href });
    }

    if (tool === 'click') {
      var clickEl = vgResolve(args.ref);
      if (!clickEl) return JSON.stringify({ error: 'stale_ref' });
      return JSON.stringify(vgClick(clickEl));
    }

    if (tool === 'hover') {
      var hoverEl = vgResolve(args.ref);
      if (!hoverEl) return JSON.stringify({ error: 'stale_ref' });
      hoverEl.scrollIntoView({ block: 'center', inline: 'center' });
      var hoverOpts = { bubbles: true, cancelable: true, view: window };
      hoverEl.dispatchEvent(new PointerEvent('pointerover', hoverOpts));
      hoverEl.dispatchEvent(new MouseEvent('mouseover', hoverOpts));
      hoverEl.dispatchEvent(new PointerEvent('pointermove', hoverOpts));
      hoverEl.dispatchEvent(new MouseEvent('mousemove', hoverOpts));
      return JSON.stringify({ ok: true, url: location.href });
    }

    if (tool === 'type') {
      var typeEl = vgResolve(args.ref);
      if (!typeEl) return JSON.stringify({ error: 'stale_ref' });
      if (typeEl.tagName.toLowerCase() === 'select') {
        return JSON.stringify({ error: 'Ref names a select element; use browser_select.' });
      }
      vgSetValue(typeEl, String(args.text == null ? '' : args.text));
      if (args.submit) vgSubmit(typeEl);
      return JSON.stringify({ ok: true, url: location.href });
    }

    if (tool === 'press') {
      var key = String(args.key || '');
      if (!key) return JSON.stringify({ error: 'browser_press needs a key' });
      var targetEl = document.activeElement || document.body;
      targetEl.dispatchEvent(
        new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true })
      );
      targetEl.dispatchEvent(new KeyboardEvent('keyup', { key: key, bubbles: true }));
      if (key === 'Enter' && targetEl !== document.body) vgSubmit(targetEl);
      vgScrollFor(key);
      return JSON.stringify({ ok: true });
    }

    if (tool === 'select') {
      var selectEl = vgResolve(args.ref);
      if (!selectEl) return JSON.stringify({ error: 'stale_ref' });
      if (selectEl.tagName.toLowerCase() !== 'select') {
        return JSON.stringify({ error: 'Ref is not a select element.' });
      }
      var wanted = String(args.value == null ? '' : args.value);
      selectEl.value = wanted;
      if (selectEl.value !== wanted) {
        var options = [];
        for (var i = 0; i < selectEl.options.length && options.length < 20; i++) {
          options.push(selectEl.options[i].value);
        }
        return JSON.stringify({
          error: 'No option with that value. Available: ' + options.join(', '),
        });
      }
      selectEl.dispatchEvent(new Event('input', { bubbles: true }));
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify({ ok: true, value: selectEl.value });
    }

    if (tool === 'scroll') {
      var amount = Number(args.pages);
      if (!isFinite(amount) || amount <= 0) amount = 1;
      var scope = args.ref ? vgResolve(args.ref) : null;
      if (args.ref && !scope) return JSON.stringify({ error: 'stale_ref' });
      var direction = String(args.direction || 'down');
      var target =
        scope && scope !== document.body && scope !== document.documentElement
          ? scope
          : null;
      var distance = (target ? target.clientHeight : window.innerHeight) * amount;
      if (target) {
        if (direction === 'top') target.scrollTop = 0;
        else if (direction === 'bottom') target.scrollTop = target.scrollHeight;
        else target.scrollTop += direction === 'up' ? -distance : distance;
      } else if (direction === 'top') {
        window.scrollTo(0, 0);
      } else if (direction === 'bottom') {
        window.scrollTo(0, document.body.scrollHeight);
      } else {
        window.scrollBy(0, direction === 'up' ? -distance : distance);
      }
      return JSON.stringify({
        ok: true,
        url: location.href,
        y: Math.round(target ? target.scrollTop : window.scrollY),
      });
    }

    if (tool === 'text') {
      var limit = Number(args.max_chars);
      if (!isFinite(limit) || limit <= 0) limit = 20000;
      var body = document.body;
      var all = body ? body.innerText || body.textContent || '' : '';
      var clipped = all.length > limit;
      return JSON.stringify({
        url: location.href,
        title: document.title,
        text: all.slice(0, limit),
        truncated: clipped,
        total_chars: all.length,
      });
    }

    if (tool === 'wait_probe') {
      // Synchronous on purpose. wry's macOS `eval_with_callback` serializes the
      // completion value of the script and never awaits a Promise, so a page
      // that resolved on a later tick would answer `{}` and every wait would
      // look satisfied. tools.rs polls this probe and owns the deadline.
      var wantedText = args.text == null ? '' : String(args.text);
      var wantedRef = args.ref == null ? '' : String(args.ref);
      var bodyText = document.body
        ? document.body.innerText || document.body.textContent || ''
        : '';
      var textReady = !wantedText || bodyText.indexOf(wantedText) !== -1;
      var refReady = !wantedRef || !!vgResolve(wantedRef);
      return JSON.stringify({ ok: textReady && refReady, url: location.href });
    }

    if (tool === 'target') {
      // Where a click would land, used by tests and diagnostics.
      var targetRef = vgResolve(args.ref);
      return JSON.stringify({ ok: !!targetRef, url: location.href });
    }

    return JSON.stringify({ error: 'Unknown browser action: ' + tool });
  } catch (error) {
    return JSON.stringify({ error: String((error && error.message) || error) });
  }
}
