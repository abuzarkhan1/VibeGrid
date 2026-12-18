// Per-turn Design Canvas context injected into the prompt for the linked chat.
// Only trusted ids come from the store: the work/page binding and the last
// selection chips pushed by the canvas pane. The agent still reads the work
// before writing (load-first rule).

import { canvasGet, canvasList } from "./canvasApi";
import type { CanvasChatSelection, CanvasWork } from "./types";

const selections = new Map<string, CanvasChatSelection>();

/** Remembers the latest selection chip a canvas pane pushed for a thread. */
export function rememberCanvasSelection(
  selection: CanvasChatSelection | null,
): void {
  if (!selection) return;
  const threadId = selection.threadId.trim();
  if (!threadId) return;
  selections.set(threadId, selection);
}

export function canvasSelectionForThread(
  threadId: string,
): CanvasChatSelection | undefined {
  return selections.get(threadId.trim());
}

export function clearCanvasSelection(threadId: string): void {
  selections.delete(threadId.trim());
}

function isPlaceholderTitle(title: string): boolean {
  const trimmed = title.trim().toLowerCase();
  return (
    !trimmed ||
    trimmed === "untitled" ||
    trimmed === "untitled canvas" ||
    trimmed === "new canvas" ||
    trimmed === "design canvas"
  );
}

/**
 * Prompt block telling every provider (MCP or not) that the Design Canvas
 * tools exist for this turn and how to reach them. Pushed whenever the canvas
 * bridge is attached, including turns with no linked work yet.
 */
export function buildCanvasToolsNotice(executable?: string): string {
  const cli = executable?.trim()
    ? `"${executable.trim()}"`
    : `"$VIBEGRID_CANVAS_EXECUTABLE"`;
  return [
    "<vibegrid_canvas_tools>",
    "Design Canvas tools are available in this turn as the vibegrid_canvas MCP server (canvas_guide, canvas_list, canvas_create, canvas_open, canvas_read, canvas_put_view, canvas_edit_layers, canvas_screenshot, canvas_update, canvas_delete, and related tools). For design requests use these tools instead of writing HTML files, and call canvas_guide once before the first write.",
    `If the vibegrid_canvas tools are not in your tool list, use the canvas CLI fallback: run \`${cli} canvas tools\` to list tools and \`${cli} canvas tool --name NAME --json '{...arguments}'\` to call one. Shells started by VibeGrid also carry the session capability environment (VIBEGRID_CANVAS_EXECUTABLE and friends).`,
    "</vibegrid_canvas_tools>",
  ].join("\n");
}

/**
 * Builds the `<vibegrid_canvas>` context block for one chat turn, or null when
 * the thread is not linked to a Design Canvas work (or the store is
 * unavailable, e.g. outside Tauri).
 */
export async function buildCanvasTurnContext(
  threadId: string,
): Promise<string | null> {
  const id = threadId.trim();
  if (!id) return null;
  let work: CanvasWork | null = null;
  try {
    const listed = await canvasList({ threadId: id, archived: false, limit: 1 });
    const summary = listed.works[0];
    if (summary) {
      const payload = await canvasGet(summary.id);
      work = payload.work ?? null;
    }
  } catch {
    return null;
  }
  if (!work) return null;
  const selection = canvasSelectionForThread(id);
  const lines: string[] = [
    "<vibegrid_canvas>",
    `This chat is linked to Design Canvas work ${work.id} "${work.title}".`,
    `Pages: ${work.pages.map((page) => `${page.id} (${page.title})`).join(", ")}.`,
    "For design requests use the vibegrid_canvas tools instead of writing HTML files: call canvas_guide once before the first write, read the work and frame with canvas_read / canvas_read_layers before editing, keep existing layer ids, and finish with canvas_screenshot and a verdict.",
  ];
  if (isPlaceholderTitle(work.title)) {
    lines.push(
      "The work title is still a placeholder: propose a concrete title with canvas_update once the design intent is clear.",
    );
  }
  if (selection && selection.workId === work.id) {
    const parts = [`page ${selection.pageId}`];
    if (selection.frameIds.length) {
      parts.push(`frames [${selection.frameIds.join(", ")}]`);
    }
    if (selection.layerIds.length) {
      parts.push(`layers [${selection.layerIds.join(", ")}]`);
    }
    lines.push(`Current selection: ${parts.join(", ")}.`);
  }
  lines.push("</vibegrid_canvas>");
  return lines.join("\n");
}
