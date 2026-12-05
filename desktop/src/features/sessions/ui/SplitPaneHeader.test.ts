import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SplitPaneHeader } from "./SplitPaneHeader";

function render(overrides: Partial<Parameters<typeof SplitPaneHeader>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(SplitPaneHeader, {
      title: "Fix the flaky upload test",
      harness: "claude",
      model: "claude:sonnet-5",
      runtimeMode: "auto-accept-edits",
      cwd: "/Users/example/Desktop/vibegrid",
      focused: true,
      onClose: vi.fn(),
      ...overrides,
    }),
  );
}

describe("SplitPaneHeader", () => {
  it("shows the live model, permission mode and working folder", () => {
    const html = render();

    expect(html).toContain("Fix the flaky upload test");
    expect(html).toContain("Claude Sonnet 5");
    expect(html).toContain("Auto-accept edits");
    expect(html).toContain("vibegrid");
  });

  it("appends the installed CLI version when one is known", () => {
    const html = render({ version: "2.1.7" });

    expect(html).toContain("v2.1.7");
    expect(html).toContain("/Users/example/Desktop/vibegrid");
  });

  it("keeps the full detail in the row's tooltip", () => {
    const html = render({ version: "2.1.7" });

    expect(html).toContain(
      "Claude Code · Claude Sonnet 5 · Auto-accept edits · /Users/example/Desktop/vibegrid · v2.1.7",
    );
  });
});
