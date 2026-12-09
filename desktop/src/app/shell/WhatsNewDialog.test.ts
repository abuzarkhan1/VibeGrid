import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { version as packagedVersion } from "../../../src-tauri/tauri.conf.json";
import { presentReleaseNotes } from "../model/releaseNotes";
import { WhatsNewBody } from "./WhatsNewDialog";

describe("WhatsNewBody", () => {
  it("shows the bundled notes for the packaged version", () => {
    const markup = renderToStaticMarkup(
      createElement(WhatsNewBody, { version: packagedVersion }),
    );
    expect(presentReleaseNotes(packagedVersion)?.markdown).toMatch(/\S/);
    expect(markup).toContain("What&#x27;s new in VibeGrid " + packagedVersion);
    expect(markup).not.toContain("See all VibeGrid release notes");
  });

  it("links to the website when release notes are unavailable", () => {
    const markup = renderToStaticMarkup(
      createElement(WhatsNewBody, { version: "0.1.25" }),
    );

    expect(markup).toContain("See all VibeGrid release notes");
    expect(markup).toContain("https://thevibegrid.com/changelog");
    expect(markup).toContain("What&#x27;s new in VibeGrid 0.1.25");
    expect(markup).not.toContain("## [0.1.25]");
  });
});
