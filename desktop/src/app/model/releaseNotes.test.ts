import { describe, expect, it } from "vitest";
import {
  formatReleaseDate,
  isFeatureRelease,
  presentReleaseNotes,
  releaseHighlights,
  releaseNotesForVersion,
  releaseNotesTitle,
  releaseSections,
} from "./releaseNotes";

const fixture = `# Changelog

## [Unreleased]

### Added
- Future work.

## [0.1.3] - 2026-09-01

### Fixed
- Newer fix.

## [0.1.2] - 2026-08-31

### Added
- Requested feature.

## [0.1.1]

### Fixed
- Older fix.
`;

describe("releaseNotesForVersion", () => {
  it("extracts only the requested release", () => {
    const release = releaseNotesForVersion("0.1.2", fixture);

    expect(release?.source).toEqual({ version: "0.1.2" });
    expect(releaseNotesTitle(release!.source.version)).toBe(
      "What's new in VibeGrid 0.1.2",
    );
    expect(release?.markdown).toContain("## [0.1.2]");
    expect(release?.markdown).not.toContain("## [0.1.3]");
    expect(release?.markdown).not.toContain("## [0.1.1]");
  });

  it.each(["", "   ", "Unreleased", "9.9.9"])(
    "returns null for unavailable version %j",
    (version) => {
      expect(releaseNotesForVersion(version, fixture)).toBeNull();
    },
  );

  it("requires the heading to occupy the complete line", () => {
    const malformed = `## Prefix [0.1.2]\nNo.\n\n## [0.1.2] soon\nStill no.`;
    expect(releaseNotesForVersion("0.1.2", malformed)).toBeNull();
  });

  it.each(["## [0.1.2]\n\nUndated.", "## [0.1.2] - 2026-08-31\n\nDated."])(
    "accepts supported heading %j",
    (changelog) => {
      expect(releaseNotesForVersion("0.1.2", changelog)?.markdown).toBe(
        changelog,
      );
    },
  );

  it("extracts the final release through the end of the changelog", () => {
    const release = releaseNotesForVersion("0.1.1", fixture);
    expect(release?.markdown).toContain("Older fix.");
  });

  it("escapes the requested version before matching", () => {
    expect(
      releaseNotesForVersion("0.1.2+test", "## [0.1.2+test]\n\nExact."),
    ).toEqual({
      source: { version: "0.1.2+test" },
      markdown: "## [0.1.2+test]\n\nExact.",
    });
  });
});

describe("releaseSections", () => {
  it("splits notes by topic and keeps untitled notes first", () => {
    expect(
      releaseSections("Intro.\n\n### Board\n\n- One.\n\n### Empty\n\n### Crew\n- Two."),
    ).toEqual([
      { title: null, markdown: "Intro." },
      { title: "Board", markdown: "- One." },
      { title: "Crew", markdown: "- Two." },
    ]);
  });

  it("returns nothing for empty notes", () => {
    expect(releaseSections("")).toEqual([]);
  });
});

describe("releaseHighlights", () => {
  it("takes the first sentence of each topic without markdown", () => {
    const sections = releaseSections(
      "### Board\n- **Plan** `v0.2.1` in [the app](https://example.com). More.\n- Next.\n### Crew\n- No full stop",
    );
    expect(releaseHighlights(sections)).toEqual([
      { title: "Board", detail: "Plan v0.2.1 in the app." },
      { title: "Crew", detail: "No full stop" },
    ]);
  });

  it("skips topics that have no title or no list", () => {
    expect(
      releaseHighlights(releaseSections("- Loose.\n### Prose\nOnly text.")),
    ).toEqual([]);
  });
});

describe("presentReleaseNotes", () => {
  it("drops the version heading and keeps the dated body", () => {
    expect(presentReleaseNotes("0.1.2", fixture)).toEqual({
      version: "0.1.2",
      date: "2026-08-31",
      markdown: "### Added\n- Requested feature.",
    });
  });

  it("keeps undated releases without a date", () => {
    expect(presentReleaseNotes("0.1.1", fixture)).toEqual({
      version: "0.1.1",
      date: null,
      markdown: "### Fixed\n- Older fix.",
    });
  });

  it("returns null when the version is missing", () => {
    expect(presentReleaseNotes("9.9.9", fixture)).toBeNull();
  });
});

describe("formatReleaseDate", () => {
  it("formats a changelog ISO date", () => {
    expect(formatReleaseDate("2026-09-01")).toBe("1 Sep 2026");
  });

  it.each(["soon", "2026-13-01", "2026-09-1"])(
    "leaves invalid date %j alone",
    (value) => {
      expect(formatReleaseDate(value)).toBe(value);
    },
  );
});

describe("isFeatureRelease", () => {
  it("treats a new minor as a feature release and a patch as a notice", () => {
    expect(isFeatureRelease("0.16.0")).toBe(true);
    expect(isFeatureRelease("1.4.0")).toBe(true);
    expect(isFeatureRelease("1.0.0")).toBe(true);
    expect(isFeatureRelease("2.0.0")).toBe(true);
    expect(isFeatureRelease(" 0.17.0 ")).toBe(true);
    expect(isFeatureRelease("0.16.1")).toBe(false);
    expect(isFeatureRelease("0.16.12")).toBe(false);
    expect(isFeatureRelease("0.16")).toBe(false);
    expect(isFeatureRelease("")).toBe(false);
  });
});
