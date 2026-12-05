/* WebMCP compatibility shim. Injected at document start into VibeGrid's own
 * browser panes, top-level frame only. A page registers tools here; the host
 * lists them and invokes them over the dedicated vibegridWebMcp message
 * handler. Nothing in this file talks to any other app channel, and it never
 * shadows a native WebMCP implementation that loaded first. */
(function () {
  "use strict";
  if (window.top !== window) {
    return;
  }
  var HANDLER = "vibegridWebMcp";
  var MAX_TOOLS = 64;
  var MAX_NAME = 128;
  var MAX_TITLE = 1024;
  var MAX_DESCRIPTION = 4096;
  var MAX_SCHEMA = 16 * 1024;

  function post(payload) {
    try {
      var ready = window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers[HANDLER];
      if (ready) {
        ready.postMessage(JSON.stringify(payload));
      }
    } catch (error) {
      /* the host went away; page code must keep working */
    }
  }

  var native = document.modelContext;
  if (native && typeof native.registerTool === "function" && !native.__vibegridShim) {
    return;
  }

  var tools = new Map();
  var controllers = new Map();
  var changes = new EventTarget();

  function fail(message) {
    throw new TypeError(message);
  }

  function byteLength(text) {
    return new TextEncoder().encode(text).length;
  }

  function checkName(name) {
    if (typeof name !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(name)) {
      fail("Tool names are 1-128 characters of letters, digits, dot, dash or underscore.");
    }
    if (byteLength(name) > MAX_NAME) {
      fail("Tool names are at most 128 bytes.");
    }
  }

  function normalize(input) {
    if (typeof input === "string") {
      var parsed = JSON.parse(input);
      return normalize(parsed);
    }
    if (!input || typeof input !== "object") {
      fail("A tool must be an object with name, description and execute.");
    }
    checkName(input.name);
    if (typeof input.execute !== "function") {
      fail("Tool " + input.name + " needs an execute(args, {signal}) function.");
    }
    var description = typeof input.description === "string" ? input.description.trim() : "";
    if (!description) {
      fail("Tool " + input.name + " needs a description.");
    }
    if (byteLength(description) > MAX_DESCRIPTION) {
      fail("Tool descriptions are at most 4096 bytes.");
    }
    var title = typeof input.title === "string" ? input.title : input.name;
    if (byteLength(title) > MAX_TITLE) {
      fail("Tool titles are at most 1024 bytes.");
    }
    var schema = input.inputSchema == null ? { type: "object" } : input.inputSchema;
    if (typeof schema === "string") {
      try {
        schema = JSON.parse(schema);
      } catch (error) {
        fail("inputSchema as a string must be a JSON object schema.");
      }
    }
    if (typeof schema !== "object" || (schema.type != null && schema.type !== "object")) {
      fail("inputSchema must be a JSON object schema.");
    }
    if (byteLength(JSON.stringify(schema)) > MAX_SCHEMA) {
      fail("Tool schemas are at most 16 KiB.");
    }
    var annotations = input.annotations && typeof input.annotations === "object"
      ? input.annotations
      : {};
    return {
      name: input.name,
      title: title,
      description: description,
      inputSchema: schema,
      annotations: {
        readOnlyHint: annotations.readOnlyHint === true,
        consequentialHint: annotations.consequentialHint === true,
      },
      execute: input.execute,
    };
  }

  function fnv(text) {
    var hash = 0x811c9dc5;
    for (var index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index) & 0xff;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
  }

  function signatureOf(tool) {
    var parts = [
      tool.name,
      tool.description,
      JSON.stringify(tool.inputSchema),
    ].join("\u0000");
    var hex = fnv(parts).toString(16);
    return "00000000".slice(hex.length) + hex;
  }

  function serialize(tool) {
    return {
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
      signature: signatureOf(tool),
    };
  }

  function postTools() {
    var list = [];
    tools.forEach(function (tool) {
      list.push(serialize(tool));
    });
    post({ kind: "tools", tools: list });
    changes.dispatchEvent(new Event("toolchange"));
  }

  function registerTool(input) {
    var tool = normalize(input);
    if (!tools.has(tool.name) && tools.size >= MAX_TOOLS) {
      fail("A page can register at most " + MAX_TOOLS + " tools.");
    }
    var previous = tools.get(tool.name);
    if (previous) {
      abortTool(tool.name);
    }
    tools.set(tool.name, tool);
    postTools();
  }

  function unregisterTool(name) {
    if (!tools.has(name)) {
      return;
    }
    abortTool(name);
    tools.delete(name);
    postTools();
  }

  function abortTool(name) {
    var pending = controllers.get(name);
    if (pending) {
      pending.forEach(function (controller) {
        controller.abort("The tool was unregistered.");
      });
      controllers.delete(name);
    }
  }

  function provideContext(context) {
    if (typeof context === "string") {
      context = JSON.parse(context);
    }
    if (!context || !Array.isArray(context.tools)) {
      fail("provideContext expects {tools: [...]}.");
    }
    var names = context.tools.map(function (input) {
      var tool = normalize(input);
      tools.set(tool.name, tool);
      return tool.name;
    });
    if (tools.size > MAX_TOOLS) {
      fail("A page can register at most " + MAX_TOOLS + " tools.");
    }
    postTools();
    return names;
  }

  function clearContext() {
    tools.forEach(function (_, name) {
      abortTool(name);
    });
    tools.clear();
    postTools();
  }

  function executeTool(name, args, options) {
    var tool = tools.get(name);
    if (!tool) {
      return Promise.reject(new Error("No page tool named " + name + "."));
    }
    var timeout = options && typeof options.timeoutMs === "number" ? options.timeoutMs : 30000;
    var controller = new AbortController();
    var set = controllers.get(name) || new Set();
    set.add(controller);
    controllers.set(name, set);
    var timer = setTimeout(function () {
      controller.abort("The page tool timed out.");
    }, timeout);
    return Promise.race([
      Promise.resolve().then(function () {
        return tool.execute(args, { signal: controller.signal });
      }),
      watchAbort(controller),
    ])
      .finally(function () {
        clearTimeout(timer);
        set.delete(controller);
        if (!set.size) {
          controllers.delete(name);
        }
      });
  }

  function abortError(controller) {
    var reason = controller.signal.reason;
    if (typeof reason === "string" && reason) {
      return new Error(reason);
    }
    if (reason && typeof reason.message === "string") {
      return new Error(reason.message);
    }
    return new Error("The page tool timed out.");
  }

  /* A tool that ignores its signal still gets answered on abort, so the host
   * never waits on a call the page can no longer complete. */
  function watchAbort(controller) {
    return new Promise(function (_resolve, reject) {
      if (controller.signal.aborted) {
        reject(abortError(controller));
        return;
      }
      controller.signal.addEventListener(
        "abort",
        function () {
          reject(abortError(controller));
        },
        { once: true },
      );
    });
  }

  var modelContext = {
    __vibegridShim: true,
    registerTool: registerTool,
    unregisterTool: unregisterTool,
    getTools: function () {
      var list = [];
      tools.forEach(function (tool) {
        list.push(serialize(tool));
      });
      return list;
    },
    executeTool: executeTool,
    addEventListener: function (type, listener, options) {
      changes.addEventListener(type, listener, options);
    },
    removeEventListener: function (type, listener, options) {
      changes.removeEventListener(type, listener, options);
    },
    dispatchEvent: function (event) {
      return changes.dispatchEvent(event);
    },
  };
  try {
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      enumerable: true,
      value: modelContext,
    });
  } catch (error) {
    document.modelContext = modelContext;
  }
  if (!navigator.modelContext || !navigator.modelContext.provideContext) {
    try {
      Object.defineProperty(navigator, "modelContext", {
        configurable: true,
        enumerable: true,
        value: {
          __vibegridShim: true,
          provideContext: provideContext,
          clearContext: clearContext,
          registerTool: registerTool,
          unregisterTool: unregisterTool,
        },
      });
    } catch (error) {
      /* a read-only navigator slot is fine; document.modelContext is the API */
    }
  }

  /* Host bridge: the only entry points the native side calls. `cancel` aborts
   * a call the host gave up on; the call id map is per document. */
  var inFlightByCall = new Map();
  Object.defineProperty(window, "__vibegridWebMcp", {
    configurable: true,
    enumerable: false,
    value: {
      list: function () {
        var list = [];
        tools.forEach(function (tool) {
          list.push(serialize(tool));
        });
        return JSON.stringify({ tools: list });
      },
      invoke: function (callId, name, argsJson, timeoutMs) {
        var tool = tools.get(name);
        if (!tool) {
          post({
            kind: "result",
            callId: callId,
            ok: false,
            error: "No page tool named " + name + ".",
          });
          return true;
        }
        var args;
        try {
          args = argsJson == null || argsJson === "" ? {} : JSON.parse(argsJson);
        } catch (error) {
          post({
            kind: "result",
            callId: callId,
            ok: false,
            error: "The tool arguments were not valid JSON.",
          });
          return true;
        }
        var controller = new AbortController();
        inFlightByCall.set(callId, controller);
        var timer = setTimeout(function () {
          controller.abort("The page tool timed out.");
        }, typeof timeoutMs === "number" ? timeoutMs : 30000);
        Promise.race([
          Promise.resolve().then(function () {
            return tool.execute(args, { signal: controller.signal });
          }),
          watchAbort(controller),
        ])
          .then(function (result) {
            var encoded;
            try {
              encoded = JSON.stringify(result === undefined ? null : result);
            } catch (error) {
              post({
                kind: "result",
                callId: callId,
                ok: false,
                error: "The tool result was not JSON-serializable.",
              });
              return;
            }
            post({ kind: "result", callId: callId, ok: true, result: JSON.parse(encoded) });
          })
          .catch(function (error) {
            var message = error && error.message ? String(error.message) : "The page tool failed.";
            post({ kind: "result", callId: callId, ok: false, error: message });
          })
          .finally(function () {
            clearTimeout(timer);
            inFlightByCall.delete(callId);
          });
        return true;
      },
      cancel: function (callId) {
        var entry = inFlightByCall.get(callId);
        if (entry) {
          entry.abort("The page changed.");
        }
        return true;
      },
    },
  });
})();
