// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentMarkdown } from "./AgentMarkdown";

const files = [
  { name: "guide.md", path: "/repo/guide.md", relative: "guide.md" },
  { name: "a.md", path: "/repo/dir/a.md", relative: "dir/a.md" },
];

vi.mock("../../files/model/fileIndex", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../files/model/fileIndex")>();
  return {
    ...actual,
    peekProjectFiles: (cwd: string) => (cwd === "/repo" ? files : null),
  };
});

describe("markdown wiki links", () => {
  let root: Root;
  let container: HTMLDivElement;
  const onOpenFile = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    onOpenFile.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(text: string) {
    await act(async () =>
      root.render(
        createElement(AgentMarkdown, { text, cwd: "/repo", onOpenFile }),
      ),
    );
  }

  function wikiLinks() {
    return [...container.querySelectorAll<HTMLAnchorElement>("a.wiki-link")];
  }

  it("renders a labelled wiki link and opens the Markdown file", async () => {
    await render("See [[guide|Setup]].");
    const [link] = wikiLinks();
    expect(link?.textContent).toBe("Setup");
    await act(async () => link!.click());
    expect(onOpenFile).toHaveBeenCalledWith("/repo/guide.md", undefined);
  });

  it("resolves a nested target with an anchor and Markdown default", async () => {
    await render("[[dir/a#H2]]");
    const [link] = wikiLinks();
    expect(link?.textContent).toBe("dir/a#H2");
    await act(async () => link!.click());
    expect(onOpenFile).toHaveBeenCalledWith("/repo/dir/a.md", undefined);
  });

  it("keeps escapes, embeds and URLs literal while linking the rest", async () => {
    await render(
      "\\[[guide]] ![[shot.png]] [[https://example.com]] [[guide]]",
    );
    expect(wikiLinks()).toHaveLength(1);
    expect(container.textContent).toContain("[[guide]]");
    expect(container.textContent).toContain("![[shot.png]]");
    await act(async () => wikiLinks()[0]!.click());
    expect(onOpenFile).toHaveBeenCalledWith("/repo/guide.md", undefined);
  });

  it("does not turn code spans or fences into links", async () => {
    await render("Use `[[guide]]` here\n\n```\n[[guide]]\n```");
    expect(wikiLinks()).toHaveLength(0);
    expect(container.textContent).toContain("[[guide]]");
  });

  it("links wiki targets inside blockquotes without leaking the prefix", async () => {
    await render("> quoted [[guide]]\n> second line");
    const [link] = wikiLinks();
    expect(link?.textContent).toBe("guide");
    expect(container.querySelector("blockquote")?.textContent).not.toContain(
      ">",
    );
  });

  it("mutes a wiki target missing from the loaded file index", async () => {
    await render("[[missing]] and [[guide]]");
    const [missing, present] = wikiLinks();
    expect(missing?.classList.contains("wiki-link-missing")).toBe(true);
    expect(present?.classList.contains("wiki-link-missing")).toBe(false);
  });
});
