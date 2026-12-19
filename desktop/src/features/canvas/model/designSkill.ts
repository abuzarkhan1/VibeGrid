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
