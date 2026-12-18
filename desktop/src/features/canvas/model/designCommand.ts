import type { BuiltinSkill } from "../../skills/model/skills";

export const DESIGN_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "design",
  invocation: "design",
  description:
    "Build a design in the Canvas: the agent works in a canvas pane beside this chat.",
  scope: "builtin",
  source: "vibegrid",
};

/** Detects a leading `/design` command and strips it from the prompt. */
export function consumeDesignCommand(text: string): {
  text: string;
  matched: boolean;
} {
  const match = text.match(/^\s*\/design(?=\s|$)\s*/i);
  if (!match) return { text, matched: false };
  return { text: text.slice(match[0].length), matched: true };
}

/**
 * Prompt block for a `/design` turn: tells the agent to build in the Design
 * Canvas with the canvas tools and to open the work for the user first.
 */
export const DESIGN_TURN_DIRECTIVE = [
  "<vibegrid_design>",
  "The user started this turn with the /design command. Build the requested design in Design Canvas with the vibegrid_canvas tools, not with files in the project.",
  "1. Call canvas_guide once before the first write and follow its brief and review steps.",
  "2. If this chat is not linked to a work yet, call canvas_create with a concrete title, then canvas_open so the canvas pane opens beside the chat. If it is already linked, call canvas_open on that work.",
  "3. Build the screens with canvas_put_view (one visual group per call) and refine with canvas_edit_layers. Finish with canvas_screenshot and a short verdict.",
  "</vibegrid_design>",
].join("\n");
