import { newCanvasId } from "./canvasIds";
import type { DesignFrame, DesignLayer } from "./types";

export const states = [
  "Default",
  "Loading",
  "Empty",
  "Error",
  "Success",
  "Hover",
  "Focus",
  "Active",
  "Disabled",
] as const;
const extraStates = {
  Processing: ["Processing payment…", ""],
  Declined: ["Payment declined", "Try another method"],
  Confirmed: ["Order confirmed", "Continue"],
  "No matches": ["No matches found", "Clear search"],
  "Permission denied": ["Access is turned off", "Review permissions"],
  Buffering: ["Buffering…", "Cancel"],
  Playing: ["Playing", "Pause"],
  Idle: ["Ready", "Start"],
  Running: ["Timer running", "Pause"],
  Paused: ["Timer paused", "Resume"],
  Saved: ["Saved", "Continue"],
  Offline: ["You're offline", "Retry"],
  Timeout: ["Request timed out", "Retry"],
  Partial: ["Some results are unavailable", "Retry"],
  Expired: ["Session expired", "Sign in"],
  Uploading: ["Uploading · 60%", "Cancel"],
  Filtered: ["Matching records", "Clear filters"],
  Open: ["Choose an option", "Close"],
  Searching: ["Searching…", "Cancel"],
  Selected: ["Selection saved", "Continue"],
  Filled: ["Ready to submit", "Continue"],
  Invalid: ["Check the highlighted fields", "Edit"],
  Valid: ["Details verified", "Continue"],
} as const;
export type ScreenState = string;

export function relevantStates(
  frame: DesignFrame,
  selected?: string,
): ScreenState[] {
  const nodes = frame.layers.nodes.filter(
    (n): n is Extract<DesignLayer, { type: "element" }> =>
      n.type === "element" && (!selected || n.id === selected),
  );
  const tags = new Set(nodes.map((n) => n.tag));
  const result = new Set<ScreenState>(states);
  const include = (...list: ScreenState[]) =>
    list.forEach((s) => result.add(s));
  if (tags.has("input") || tags.has("textarea") || tags.has("form"))
    include("Filled", "Invalid", "Valid");
  if (
    tags.has("select") ||
    nodes.some((n) => n.attributes?.role === "combobox")
  )
    include("Open", "Searching", "Selected");
  if (/stopwatch|timer/i.test(frame.title))
    include("Idle", "Running", "Paused", "Saved");
  if (tags.has("table")) include("Filtered", "Partial");
  if (/sign[ -]?in|login|authentication/i.test(frame.title))
    include("Expired", "Invalid");
  if (
    /upload/i.test(frame.title) ||
    nodes.some((n) => n.attributes?.type === "file")
  )
    include("Uploading");
  if (
    tags.has("table") ||
    /api|feed|dashboard|search|upload|orders/i.test(frame.title)
  )
    include("Offline", "Timeout", "Partial");
  const context = [
    frame.title,
    ...nodes.flatMap((n) => [
      n.attributes?.["data-name"],
      n.attributes?.["aria-label"],
      n.attributes?.placeholder,
    ]),
  ].join(" ");
  if (/\b(checkout|payment|pay|billing)\b/i.test(context))
    include("Processing", "Declined", "Confirmed");
  if (
    /search|find results/i.test(context) ||
    nodes.some((n) => n.attributes?.type === "search")
  )
    include("Searching", "No matches", "Filtered");
  if (
    /camera|microphone|geolocation|location access|notifications/i.test(context)
  )
    include("Permission denied");
  if (
    tags.has("video") ||
    tags.has("audio") ||
    /media player|music player/i.test(context)
  )
    include("Buffering", "Playing", "Paused");
  return [...result];
}

export const flowRules =
  'For new screens infer states from actual controls and routes. Include payment processing and decline, search with no matches, permissions or media buffering only where applicable. Do not add extra screens during a scoped edit. For app and web screens build editable state frames in the same page, named "Screen · State" (Default, Loading, Empty, Error, Success, Hover, Focus, Active, Disabled). Also name domain states like Stopwatch · Running, Paused or Saved. Use the same prefix and put device names before the separator. Keep shell and geometry consistent. Use realistic data, skeletons, recovery and validation. Mark each transition control data-name="Action → Screen · State" including retries, back and alternate paths. Stream the first layout skeleton immediately using canvas_put_view. Use canvas_edit_layers as each element is ready, putting workId, pageId, frameId before operations. Send one logical change per operation. Never reapply unapproved operations if approvedOperationIndices is returned. Send workId, pageId, title, group (section name) and dimensions before html in tool arguments to enable live previews. Respect locked frames. For inputs, uploads, tables and auth include validation, offline, partial data, progress, timeout and retry as appropriate.';

export function splitState(title: string) {
  const parts = title.split(" · ");
  const state = [
    ...states,
    ...(Object.keys(extraStates) as (keyof typeof extraStates)[]),
  ].find((s) => s.toLowerCase() === parts[parts.length - 1]?.toLowerCase());
  const suffix = parts[parts.length - 1]?.trim();
  const name = parts.slice(0, -1).join(" · ").trim();
  if (name && suffix) return { name, state: state ?? suffix };
  return { name: title, state: "Default" as const };
}

export function screenGroups(frames: readonly DesignFrame[]) {
  const groups: { name: string; frames: Map<ScreenState, DesignFrame> }[] = [];
  for (const frame of frames) {
    if (frame.hidden) continue;
    const { name, state } = splitState(frame.title);
    let group = groups.find((g) => g.name === name && !g.frames.has(state));
    if (!group) {
      group = { name, frames: new Map() };
      groups.push(group);
    }
    group.frames.set(state, frame);
  }
  return groups;
}

export const transitions: Record<ScreenState, [string, ScreenState][]> = {
  Processing: [
    ["Approved", "Confirmed"],
    ["Rejected", "Declined"],
  ],
  Declined: [["Try another method", "Default"]],
  Confirmed: [["Continue", "Default"]],
  "No matches": [["Clear search", "Default"]],
  "Permission denied": [["Review permissions", "Default"]],
  Buffering: [
    ["Ready", "Playing"],
    ["Cancel", "Default"],
  ],
  Playing: [["Pause", "Paused"]],
  Idle: [["Start", "Running"]],
  Running: [
    ["Pause", "Paused"],
    ["Save", "Saved"],
  ],
  Paused: [
    ["Resume", "Running"],
    ["Reset", "Idle"],
    ["Save", "Saved"],
  ],
  Saved: [["Continue", "Default"]],
  Offline: [["Reconnect", "Loading"]],
  Timeout: [["Retry", "Loading"]],
  Partial: [["Refresh", "Loading"]],
  Expired: [["Sign in", "Default"]],
  Uploading: [
    ["Finish", "Success"],
    ["Cancel", "Default"],
    ["Failed", "Error"],
  ],
  Filtered: [["Clear filters", "Default"]],
  Open: [
    ["Search", "Searching"],
    ["Choose", "Selected"],
  ],
  Searching: [
    ["Choose", "Selected"],
    ["No matches", "Empty"],
  ],
  Selected: [["Continue", "Default"]],
  Filled: [
    ["Validate", "Valid"],
    ["Rejected", "Invalid"],
  ],
  Invalid: [["Edit", "Focus"]],
  Valid: [["Submit", "Loading"]],
  Default: [
    ["Request data", "Loading"],
    ["Point", "Hover"],
    ["Tab", "Focus"],
    ["Unavailable", "Disabled"],
  ],
  Loading: [
    ["Results", "Success"],
    ["No results", "Empty"],
    ["Request failed", "Error"],
  ],
  Empty: [
    ["Add first item", "Active"],
    ["Refresh", "Loading"],
  ],
  Error: [
    ["Retry", "Loading"],
    ["Dismiss", "Default"],
  ],
  Success: [["Continue", "Default"]],
  Hover: [
    ["Press", "Active"],
    ["Leave", "Default"],
  ],
  Focus: [
    ["Enter", "Active"],
    ["Blur", "Default"],
  ],
  Active: [
    ["Submit", "Loading"],
    ["Cancel", "Default"],
  ],
  Disabled: [["Requirements met", "Default"]],
};

export function frameLinks(frame: DesignFrame) {
  return frame.layers.nodes.flatMap((node) => {
    if (
      node.type !== "element" ||
      node.attributes?.["aria-disabled"] === "true"
    )
      return [];
    const [action, target] = node.attributes?.["data-name"]?.split(" → ") ?? [];
    return action && target ? [{ action, target }] : [];
  });
}

// Suggestions are separate trees. The original frame is never patched during review.
export function suggestState(
  base: DesignFrame,
  name: string,
  state: ScreenState,
  selected?: string,
): DesignFrame {
  const frame = { ...base, title: name + " · " + state };
  const nodes = base.layers.nodes;
  const elements = nodes.filter((n) => n.type === "element");
  const target =
    elements.find((n) => n.id === selected) ??
    elements.find(
      (n) => n.tag === "button" || n.attributes?.role === "button",
    ) ??
    elements.find((n) =>
      ["a", "input", "select", "textarea"].includes(n.tag),
    ) ??
    elements[0];
  const interaction = {
    Hover:
      "box-shadow:inset 0 0 0 100vmax rgba(100,130,230,.18);outline:2px solid #789cff",
    Focus: "outline:3px solid #397cff;outline-offset:3px",
    Active:
      "opacity:.8;transform:scale(.97);box-shadow:inset 0 2px 5px rgba(0,0,0,.24)",
    Disabled: "opacity:.38",
  };
  if (state === "Default") return frame;
  if (Object.prototype.hasOwnProperty.call(interaction, state) && target) {
    const style = interaction[state as keyof typeof interaction];
    return {
      ...frame,
      layers: {
        ...base.layers,
        nodes: nodes.map((n) =>
          n === target
            ? {
                ...target,
                attributes: {
                  ...target.attributes,
                  style: (target.attributes?.style ?? "") + ";" + style,
                  ...(state === "Disabled" ? { "aria-disabled": "true" } : {}),
                },
              }
            : n,
        ),
      },
    };
  }
  if (
    target &&
    ["input", "textarea", "select", "button"].includes(target.tag) &&
    (selected || target.tag !== "button") &&
    (!Object.prototype.hasOwnProperty.call(extraStates, state) ||
      ["Filled", "Invalid", "Valid"].includes(state))
  ) {
    const input = target.tag !== "button";
    const upload = target.attributes?.type === "file" || /upload/i.test(name);
    const attributes: Record<string, string> = { ...target.attributes };
    const invalid = state === "Error" || state === "Invalid";
    const message =
      state === "Filled"
        ? "Ready to submit"
        : state === "Valid"
          ? "Verified"
          : state === "Loading"
            ? upload
              ? "Uploading…"
              : input
                ? "Checking…"
                : "Working…"
            : invalid
              ? upload
                ? "Upload failed"
                : input
                  ? "Check this field"
                  : "Retry"
              : state === "Success"
                ? upload
                  ? "Uploaded"
                  : "Confirmed"
                : input
                  ? "Choose an option"
                  : "No items";
    if (invalid) attributes["aria-invalid"] = "true";
    if (state === "Loading") attributes["aria-busy"] = "true";
    if (input) {
      attributes.placeholder = message;
      if (state === "Empty") delete attributes.value;
      if (
        target.tag === "input" &&
        ["Filled", "Valid", "Invalid"].includes(state) &&
        target.attributes?.type !== "file"
      )
        attributes.value = invalid
          ? "invalid"
          : target.attributes?.type === "email"
            ? "alex@example.com"
            : "Alex";
    }
    if (state === "Loading") attributes["aria-disabled"] = "true";
    if (state === "Loading" || state === "Empty" || state === "Success")
      delete attributes["data-name"];
    attributes.style =
      (attributes.style ?? "") +
      ";outline:2px solid " +
      (invalid ? "#d33e47" : state === "Success" ? "#20966b" : "#789cff");
    const replacements = new Set<string>();
    const index = new Map(nodes.map((n) => [n.id, n]));
    const remove = (id: string) => {
      if (replacements.has(id)) return;
      replacements.add(id);
      const item = index.get(id);
      if (item?.type === "element") item.children?.forEach(remove);
    };
    const children: string[] = [];
    const additions: DesignLayer[] = [];
    if (target.tag !== "input") {
      target.children?.forEach(remove);
      const text = newCanvasId("layer");
      additions.push({ type: "text", id: text, text: message });
      if (target.tag === "select") {
        const option = newCanvasId("layer");
        additions.push({
          type: "element",
          id: option,
          tag: "option",
          children: [text],
        });
        children.push(option);
      } else children.push(text);
    }
    return {
      ...frame,
      layers: {
        ...base.layers,
        nodes: [
          ...nodes
            .filter((n) => !replacements.has(n.id))
            .map((n) =>
              n === target ? { ...target, attributes, children } : n,
            ),
          ...additions,
        ],
      },
    };
  }
  const additions: DesignLayer[] = [];
  function block(tag: string, style: string, text?: string) {
    const id = newCanvasId("layer");
    const children: string[] = [];
    if (text) {
      const child = newCanvasId("layer");
      additions.push({ type: "text", id: child, text });
      children.push(child);
    }
    additions.push({
      type: "element",
      tag,
      id,
      attributes: { style },
      children,
    });
    if (tag === "button" && text) {
      const action = additions[additions.length - 1];
      if (action.type === "element")
        action.attributes!["data-name"] =
          text +
          " → " +
          name +
          " · " +
          (text === "Start" || text === "Resume"
            ? "Running"
            : text === "Pause"
              ? "Paused"
              : text.endsWith("option")
                ? "Selected"
                : ["Retry", "Refresh"].includes(text)
                  ? "Loading"
                  : "Default");
    }
    return { id, children };
  }
  const layer = block(
    "div",
    "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(13,19,32,.52);z-index:100",
  );
  const card = block(
    "div",
    "display:flex;flex-direction:column;align-items:center;gap:12px;width:82%;max-width:340px;padding:20px;box-sizing:border-box;border-radius:16px;background:#fff;color:#172033;text-align:center;font:15px system-ui",
  );
  layer.children.push(card.id);
  const auth = /login|sign in|authentication/i.test(name);
  const upload = /upload/i.test(name);
  const table = elements.some((n) => n.tag === "table");
  const [message, cta] = Object.prototype.hasOwnProperty.call(
    extraStates,
    state,
  )
    ? extraStates[state as keyof typeof extraStates]
    : state === "Loading"
      ? [
          auth
            ? "Signing in…"
            : upload
              ? "Uploading…"
              : table
                ? "Loading rows…"
                : "Loading…",
          "",
        ]
      : state === "Error"
        ? [
            auth
              ? "Sign-in failed"
              : upload
                ? "Upload failed"
                : "Couldn’t load " + name,
            "Retry",
          ]
        : state === "Empty"
          ? [
              table
                ? "No matching rows"
                : upload
                  ? "No files selected"
                  : "No results",
              "Refresh",
            ]
          : state === "Success"
            ? [
                auth
                  ? "Signed in"
                  : upload
                    ? "Upload complete"
                    : table
                      ? "Results updated"
                      : "Changes saved",
                "Continue",
              ]
            : [state, ""];
  card.children.push(block("strong", "font-size:17px", message).id);
  if (state === "Uploading") {
    const track = block(
      "div",
      "width:100%;height:6px;border-radius:6px;background:#dde3ed",
    );
    track.children.push(
      block("div", "width:60%;height:6px;border-radius:6px;background:#234dc5")
        .id,
    );
    card.children.push(track.id);
  }
  if (state === "Open")
    for (const option of ["First option", "Second option"])
      card.children.push(block("button", "padding:6px 12px", option).id);
  if (["Loading", "Searching", "Processing", "Buffering"].includes(state))
    for (const width of [90, 70, 82])
      card.children.push(
        block(
          "div",
          `background:#dde3ed;height:9px;border-radius:6px;width:${width}%`,
        ).id,
      );
  if (cta)
    card.children.push(
      block(
        "button",
        "border:0;padding:8px 16px;background:#234dc5;color:white;border-radius:8px",
        cta,
      ).id,
    );
  return {
    ...frame,
    layers: {
      roots: [...base.layers.roots, layer.id],
      // Controls covered by a blocking state must not navigate away.
      nodes: [
        ...nodes.map((node) => {
          if (node.type !== "element") return node;
          const label = node.attributes?.["data-name"];
          if (!label?.includes(" → ")) return node;
          return {
            ...node,
            attributes: {
              ...node.attributes,
              "data-name": label.split(" → ")[0],
            },
          };
        }),
        ...additions,
      ],
    },
  };
}
