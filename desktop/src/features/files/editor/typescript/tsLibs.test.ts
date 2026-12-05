import { describe, expect, it } from "vitest";

import { TS_LIBS } from "./tsLibs";

describe("TS_LIBS", () => {
  it("bundles the lib chain the service resolves by file name", () => {
    expect(TS_LIBS.size).toBe(46);
    for (const name of ["lib.es5.d.ts", "lib.es2020.d.ts", "lib.dom.d.ts"]) {
      expect(TS_LIBS.has(name)).toBe(true);
    }
  });

  it("holds declaration sources, not empty stubs", () => {
    expect(TS_LIBS.get("lib.es5.d.ts")).toContain("interface Array<T>");
    expect(TS_LIBS.get("lib.dom.d.ts")).toContain("interface Window");
  });
});
