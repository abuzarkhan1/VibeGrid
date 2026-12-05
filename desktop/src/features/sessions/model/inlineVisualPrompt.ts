// FILE: inlineVisualPrompt.ts
// Purpose: The instruction that tells a provider the transcript can draw a
//          typed visual. Without it the renderer exists but nothing ever emits
//          a `vibegrid-visual` fence.
// Layer: Sessions model (prompt text)

import {
  INLINE_VISUAL_BLOCK_TYPES,
  INLINE_VISUAL_FENCE_LANGUAGE,
} from "./inlineVisualSpec";

const EXAMPLE = {
  blocks: [
    {
      type: "stats",
      items: [
        { label: "Tests", value: "6191", detail: "passed" },
        { label: "Files", value: "595" },
      ],
    },
    {
      type: "table",
      columns: [{ label: "Step" }, { label: "Time", format: "number" }],
      rows: [["Install", 12], ["Build", 41]],
    },
  ],
};

export function inlineVisualPrompt(): string {
  return `<vibegrid_visuals>
${[
    "When numbers, a comparison, or a short checklist would read faster than prose, answer with a visual instead of a plain table or list.",
    `Write one fenced \`${INLINE_VISUAL_FENCE_LANGUAGE}\` code block whose body is JSON of the form {"blocks": [...]}.`,
    `Block types: ${INLINE_VISUAL_BLOCK_TYPES.join(", ")}. A block may also be {"type":"tabs","tabs":[{"label":"…","blocks":[…]}],"}; otherwise it is a leaf block.`,
    "Carry data only — never HTML or scripts; the app draws it with its own components.",
    "Example:",
    "```" + INLINE_VISUAL_FENCE_LANGUAGE,
    JSON.stringify(EXAMPLE),
    "```",
    "Keep the surrounding answer short: the visual replaces the table it would have repeated.",
  ].join("\n")}
</vibegrid_visuals>`;
}
