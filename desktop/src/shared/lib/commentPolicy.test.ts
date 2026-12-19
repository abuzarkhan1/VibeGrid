import { describe, expect, it } from "vitest";
import { lintDesktop, lintFileContent } from "../../../scripts/lint-comments.mjs";

describe("comment policy lint rule", () => {
  it("allows license headers, lint/type/safety directives, and EXTERNAL constraints", () => {
    const tsSource = [
      "// @vitest-environment happy-dom",
      "/// <reference types=\"vite/client\" />",
      "/* Copyright (c) Example Corp. Licensed under the MIT License. */",
      "// @ts-expect-error external global",
      "// eslint-disable-next-line react-hooks/exhaustive-deps",
      "// EXTERNAL(WebKit): Safari drops focus during display transitions.",
      "// Continuation lines belong to the same EXTERNAL block.",
      "const url = \"https://example.com//not-a-comment\";",
      "const regex = /foo\\/\\/bar/;",
    ].join("\n");
    expect(lintFileContent("src/example.ts", tsSource)).toEqual([]);

    const rustSource = [
      "// SAFETY: pointer comes from a validated FFI handle.",
      "// EXTERNAL(Windows / Git): canonicalize returns verbatim prefixes that Git rejects.",
      "const ESC: char = '\\\\';",
      "const URL: &str = \"https://example.com//ok\";",
    ].join("\n");
    expect(lintFileContent("src-tauri/src/example.rs", rustSource)).toEqual([]);

    const shSource = [
      "#!/usr/bin/env bash",
      "# shellcheck disable=SC1091",
      "# EXTERNAL(NixOS): ldconfig cache is empty on NixOS.",
    ].join("\n");
    expect(lintFileContent("scripts/example.sh", shSource)).toEqual([]);
  });

  it("rejects redundant prose, section headers, JSDoc, rustdoc, and TODO/HACK markers", () => {
    expect(lintFileContent("src/a.ts", "// Increment the counter\nlet x = 1;\n")).toHaveLength(1);
    expect(lintFileContent("src/b.ts", "/** Returns the user name. */\nexport const f = () => 1;\n")).toHaveLength(1);
    expect(lintFileContent("src/c.ts", "// EXTERNAL(WebKit): TODO: fix later\n")).toHaveLength(1);
    expect(lintFileContent("src/d.ts", "// EXTERNAL(WebKit): short\n")).toHaveLength(1);
    expect(lintFileContent("src-tauri/src/e.rs", "/// Helper function.\nfn f() {}\n")).toHaveLength(1);
    expect(lintFileContent("src/styles/f.css", "/* Header layout */\n.a { color: red; }\n")).toHaveLength(1);
    expect(lintFileContent("scripts/g.sh", "#!/bin/sh\n# Run the build\necho hi\n")).toHaveLength(1);
  });

  it("passes with zero disallowed comments across the desktop workspace", () => {
    const { scannedFiles, violations } = lintDesktop();
    expect(scannedFiles).toBeGreaterThan(2000);
    expect(violations).toEqual([]);
  });
});
