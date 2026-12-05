import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WhatsNewBody } from "./WhatsNewDialog";

describe("WhatsNewBody", () => {
  it("renders a fallback when release notes are unavailable", () => {
    const markup = renderToStaticMarkup(
      createElement(WhatsNewBody, { version: "0.1.25" }),
    );

    expect(markup).toContain("Release notes for this version are not available");
    expect(markup).toContain("What&#x27;s new in VibeGrid 0.1.25");
    expect(markup).not.toContain("## [0.1.25]");
  });
});
