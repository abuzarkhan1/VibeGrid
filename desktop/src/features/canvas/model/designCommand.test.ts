import { describe, expect, it } from "vitest";
import {
  consumeDesignCommand,
  DESIGN_COMMAND,
  DESIGN_TURN_DIRECTIVE,
} from "./designCommand";

describe("consumeDesignCommand", () => {
  it("strips a leading /design command and keeps the request", () => {
    expect(consumeDesignCommand("/design build a timer app")).toEqual({
      text: "build a timer app",
      matched: true,
    });
    expect(consumeDesignCommand("  /DESIGN   build a timer app").matched).toBe(
      true,
    );
    expect(consumeDesignCommand("  /DESIGN   build a timer app").text).toBe(
      "build a timer app",
    );
  });

  it("leaves other text and longer words alone", () => {
    expect(consumeDesignCommand("design a timer")).toEqual({
      text: "design a timer",
      matched: false,
    });
    expect(consumeDesignCommand("/designer mode")).toEqual({
      text: "/designer mode",
      matched: false,
    });
    expect(consumeDesignCommand("/plan something")).toEqual({
      text: "/plan something",
      matched: false,
    });
  });

  it("accepts the command with no prompt", () => {
    expect(consumeDesignCommand("/design")).toEqual({ text: "", matched: true });
  });
});

describe("DESIGN_COMMAND", () => {
  it("is a builtin slash command named design", () => {
    expect(DESIGN_COMMAND.kind).toBe("builtin");
    expect(DESIGN_COMMAND.name).toBe("design");
    expect(DESIGN_COMMAND.invocation).toBe("design");
  });

  it("directs the agent to build in the canvas and open the pane", () => {
    expect(DESIGN_TURN_DIRECTIVE).toContain("<vibegrid_design>");
    expect(DESIGN_TURN_DIRECTIVE).toContain("canvas_guide");
    expect(DESIGN_TURN_DIRECTIVE).toContain("canvas_create");
    expect(DESIGN_TURN_DIRECTIVE).toContain("canvas_open");
    expect(DESIGN_TURN_DIRECTIVE).toContain("canvas_put_view");
    expect(DESIGN_TURN_DIRECTIVE.trimEnd().endsWith("</vibegrid_design>")).toBe(
      true,
    );
  });
});
