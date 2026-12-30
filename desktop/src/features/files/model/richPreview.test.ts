import { describe, expect, it } from "vitest";
import { previewTarget, previewKind } from "./richPreview";
import { parseTable } from "../ui/TableView";

describe("rich file previews", () => {
  it("only resolves files in the session workspace and machine", () => {
    for (const path of [
      "../a.csv",
      "/other/a.csv",
      "remote://other/repo/a.csv",
      "https://host/a.csv",
      "bad\0.csv",
      "/repo2/a.csv",
    ])
      expect(previewTarget("remote://env/repo", path)).toBeUndefined();
    for (const path of ["./a.csv", "/repo/a.csv", "remote://env/repo/a.csv"])
      expect(previewTarget("remote://env/repo", path)?.path).toBe(
        "remote://env/repo/a.csv",
      );
    expect(previewTarget("C:\\dev", "C:\\dev\\report.HTML")?.relative).toBe(
      "report.HTML",
    );
    expect(previewTarget("/repo", "remote://env/repo/a.csv")).toBeUndefined();
  });
  it("distinguishes supported previews and code", () => {
    for (const path of [
      "a.md",
      "a.mdx",
      "image.svg",
      "img.png",
      "video.mp4",
      "file.pdf",
      "a.HTML",
      "a.tsv",
      "a.csv",
      "chart.vega.json",
      "chart.vl.json",
      "data.json",
      "analysis.ipynb",
    ])
      expect(previewKind(path)).toBeTruthy();
    expect(previewKind("source.ts")).toBeUndefined();
  });
  it("preserves quoted delimiters, newlines and duplicate headings", () => {
    const data = parseTable('a,a\r\n"b,c","x\ny"\r\n', ",");
    expect(data.rows).toEqual([["b,c", "x\ny"]]);
    expect(data.headers).toEqual(["a", "a"]);
    expect(parseTable("a\tb\n1\t2", "\t").rows).toEqual([["1", "2"]]);
    expect(parseTable('a\n"unfinished', ",").error).toBeTruthy();
  });
  it("bounds large inputs", () => {
    const data = parseTable("value\n" + "a\n".repeat(100005), ",");
    expect(data.rows.length).toBe(100000);
    expect(data.truncated).toBe(true);
  });
});
