import { describe, expect, it } from "vitest";
import ts from "typescript";

import { compilerOptionsFromTsConfig } from "./tsConfigOptions";

function config(options: Record<string, unknown>) {
  return compilerOptionsFromTsConfig({
    path: "projects/app/tsconfig.json",
    text: JSON.stringify({ compilerOptions: options }),
  });
}

describe("compilerOptionsFromTsConfig", () => {
  it("converts the project's compiler options relative to the config file", () => {
    const options = config({
      strict: true,
      target: "es2019",
      jsx: "react-jsx",
      jsxImportSource: "solid-js",
      baseUrl: ".",
      paths: { "@/*": ["src/*"] },
      noUnusedLocals: true,
    });

    expect(options).toMatchObject({
      strict: true,
      target: ts.ScriptTarget.ES2019,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: "solid-js",
      baseUrl: "projects/app",
      paths: { "@/*": ["src/*"] },
      noUnusedLocals: true,
    });
  });

  it("keeps the editor defaults for options the project leaves out", () => {
    const options = config({ strict: true });

    expect(options).toMatchObject({
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      allowJs: true,
      checkJs: true,
      strict: true,
    });
  });

  it("never emits or loads compiler plugins", () => {
    const options = config({
      noEmit: false,
      outDir: "dist",
      plugins: [{ name: "ts-plugin" }],
    });

    expect(options?.noEmit).toBe(true);
    expect(options?.plugins).toEqual([]);
  });

  it("returns null for a config that is not valid JSON", () => {
    expect(
      compilerOptionsFromTsConfig({ path: "tsconfig.json", text: "{ nope" }),
    ).toBeNull();
  });

  it("resolves a Windows config path without producing a drive-less base", () => {
    const options = compilerOptionsFromTsConfig({
      path: "C:\\repo\\app\\tsconfig.json",
      text: JSON.stringify({ compilerOptions: { baseUrl: "." } }),
    });

    expect(options?.baseUrl).toBe("C:/repo/app");
  });
});
