import bundledChangelog from "../../../CHANGELOG.md?raw";

export type ReleaseNotesTabSource = {
  version: string;
};

export type ReleaseNotesDocument = {
  source: ReleaseNotesTabSource;
  markdown: string;
};

export function isFeatureRelease(version: string): boolean {
  const parts = version.trim().split(".");
  return parts.length === 3 && parts[2] === "0";
}

export function releaseNotesTitle(version: string): string {
  return `What's new in VibeGrid ${version}`;
}

export function releaseNotesForVersion(
  version: string,
  changelog: string = bundledChangelog,
): ReleaseNotesDocument | null {
  const normalized = version.trim();
  if (!normalized || normalized === "Unreleased") return null;

  const escapedVersion = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(
    `^## \\[${escapedVersion}\\](?: - \\d{4}-\\d{2}-\\d{2})?\\r?$`,
    "gm",
  );
  const match = heading.exec(changelog);
  if (!match) return null;

  const nextHeading = /^## /gm;
  nextHeading.lastIndex = match.index + match[0].length;
  const next = nextHeading.exec(changelog);
  const markdown = changelog.slice(match.index, next?.index).trimEnd();

  return {
    source: { version: normalized },
    markdown,
  };
}

export type ReleaseNotesPresentation = {
  version: string;
  date: string | null;
  markdown: string;
};

export function presentReleaseNotes(
  version: string,
  changelog: string = bundledChangelog,
): ReleaseNotesPresentation | null {
  const release = releaseNotesForVersion(version, changelog);
  if (!release) return null;

  const escapedVersion = release.source.version.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
  const heading = new RegExp(
    `^## \\[${escapedVersion}\\](?: - (\\d{4}-\\d{2}-\\d{2}))?\\r?\\n*`,
  );
  const match = heading.exec(release.markdown);

  return {
    version: release.source.version,
    date: match?.[1] ?? null,
    markdown: match
      ? release.markdown.slice(match[0].length).trimStart()
      : release.markdown,
  };
}

export type ReleaseSection = {
  title: string | null;
  markdown: string;
};

export function releaseSections(markdown: string): ReleaseSection[] {
  return markdown
    .split(/^(?=### )/m)
    .map((part) => {
      const heading = /^### (.+?)\r?(?:\n|$)/.exec(part);
      return {
        title: heading?.[1].trim() ?? null,
        markdown: part.slice(heading?.[0].length ?? 0).trim(),
      };
    })
    .filter((section) => section.markdown);
}

export type ReleaseHighlight = { title: string; detail: string };

const plainText = (markdown: string) =>
  markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .trim();

export function releaseHighlights(
  sections: readonly ReleaseSection[],
): ReleaseHighlight[] {
  return sections.flatMap(({ title, markdown }) => {
    const lead = /^- (.+)$/m.exec(markdown)?.[1];
    if (!title || !lead) return [];
    const text = plainText(lead);
    return [{ title, detail: /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text }];
  });
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatReleaseDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return iso;
  return `${Number(match[3])} ${month} ${match[1]}`;
}
