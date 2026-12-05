import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

import {
  createTsLanguageService,
  type TsFileEdits,
} from "./tsService";

const require = createRequire(import.meta.url);
const libDir = path.join(path.dirname(require.resolve("typescript/package.json")), "lib");
const libs = new Map(
  readdirSync(libDir)
    .filter((name) => name.endsWith(".d.ts"))
    .map((name) => [name, readFileSync(path.join(libDir, name), "utf8")]),
);

function serviceFor(
  text: string,
  path = "src/a.ts",
  options: { compilerOptions?: ts.CompilerOptions } = {},
) {
  return createTsLanguageService({
    libs,
    documents: [{ path, text }],
    ...options,
  });
}

function serviceForDocuments(
  documents: [path: string, text: string][],
  options: { compilerOptions?: ts.CompilerOptions } = {},
) {
  return createTsLanguageService({
    libs,
    documents: documents.map(([documentPath, text]) => ({
      path: documentPath,
      text,
    })),
    ...options,
  });
}

/** Applies edits back to front so earlier spans keep their offsets. */
function applyEdits(text: string, file: TsFileEdits | undefined): string {
  const edits = [...(file?.edits ?? [])].sort((a, b) => b.from - a.from);
  return edits.reduce(
    (current, edit) =>
      current.slice(0, edit.from) + edit.text + current.slice(edit.to),
    text,
  );
}

const CROSS_FILE = {
  a: 'import { helper } from "./b";\nhelper();\n',
  b: "export function helper() {}\n",
};

describe("TypeScript language service", () => {
  it("completes members of a string literal", () => {
    const text = 'const value = "hello";\nvalue.';
    const service = serviceFor(text);

    const result = service.complete("src/a.ts", text.length);

    expect(result.from).toBe(text.length);
    expect(result.options.map((option) => option.label)).toContain("toUpperCase");
    expect(result.options.map((option) => option.label)).toContain("charAt");
    service.dispose();
  });

  it("reports hover type information for a variable", () => {
    const text = "const count: number = 1;\ncount";
    const service = serviceFor(text);

    const hover = service.hover("src/a.ts", text.lastIndexOf("count") + 1);

    expect(hover?.text).toContain("const count: number");
    service.dispose();
  });

  it("reports a type mismatch as an error diagnostic", () => {
    const text = 'const count: number = "nope";';
    const service = serviceFor(text);

    const diagnostics = service.diagnostics("src/a.ts");

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.code).toBe(2322);
    expect(diagnostics[0]?.severity).toBe("error");
    expect(diagnostics[0]?.from).toBe(text.indexOf("count"));
    expect(diagnostics[0]?.to).toBeGreaterThan(diagnostics[0]?.from ?? 0);
    service.dispose();
  });

  it("ignores unresolved package imports", () => {
    const text = 'import value from "missing-package";\nconst count: number = 1;\nvoid value;';
    const service = serviceFor(text);

    const diagnostics = service.diagnostics("src/a.ts");

    expect(diagnostics.map((diagnostic) => diagnostic.code)).not.toContain(2307);
    service.dispose();
  });

  it("replaces the previous document when the text changes", () => {
    const service = serviceFor('const count: number = "nope";');

    expect(service.diagnostics("src/a.ts")).toHaveLength(1);
    service.update("src/a.ts", "const count: number = 1;");

    expect(service.diagnostics("src/a.ts")).toEqual([]);
    service.dispose();
  });

  it("lists document symbols with kinds, nesting and source spans", () => {
    const text = [
      "export class Widget {",
      "  render() {}",
      "}",
      "export function make(): Widget {",
      "  return new Widget();",
      "}",
      "const label = 'x';",
    ].join("\n");
    const service = serviceFor(text);

    const symbols = service.symbols("src/a.ts");

    const names = symbols.map((symbol) => symbol.name);
    expect(names).toEqual(expect.arrayContaining(["Widget", "render", "make", "label"]));
    const widget = symbols.find((symbol) => symbol.name === "Widget")!;
    expect(widget.kind).toBe("class");
    expect(text.slice(widget.from, widget.to)).toBe("Widget");
    expect(symbols.find((symbol) => symbol.name === "label")?.kind).toBe("const");
    const render = symbols.find((symbol) => symbol.name === "render")!;
    expect(render.container).toBe("Widget");
    expect(render.depth).toBe(1);
    service.dispose();
  });

  it("returns symbols in source order without the file root", () => {
    const service = serviceFor("function beta() {}\nfunction alpha() {}\n");

    const symbols = service.symbols("src/a.ts");

    expect(symbols.map((symbol) => symbol.name)).toEqual(["beta", "alpha"]);
    expect(symbols.map((symbol) => symbol.from)).toEqual(
      [...symbols.map((symbol) => symbol.from)].sort((a, b) => a - b),
    );
    service.dispose();
  });
});

describe("TypeScript signature help", () => {
  it("reports the label, parameters and active argument", () => {
    const text = 'function greet(name: string, count: number): void {}\ngreet("a", ';
    const service = serviceFor(text);

    const help = service.signature("src/a.ts", text.length);

    expect(help?.activeSignature).toBe(0);
    expect(help?.activeParameter).toBe(1);
    expect(help?.signatures).toHaveLength(1);
    expect(help?.signatures[0]?.label).toBe(
      "greet(name: string, count: number): void",
    );
    expect(help?.signatures[0]?.parameters.map((item) => item.label)).toEqual([
      "name: string",
      "count: number",
    ]);
    service.dispose();
  });

  it("returns nothing outside an argument list", () => {
    const text = "const count = 1;";
    const service = serviceFor(text);

    expect(service.signature("src/a.ts", text.length)).toBeNull();
    service.dispose();
  });
});

describe("TypeScript navigation", () => {
  it("resolves a definition in another open document", () => {
    const service = serviceForDocuments([
      ["src/a.ts", CROSS_FILE.a],
      ["src/b.ts", CROSS_FILE.b],
    ]);

    const [location, ...rest] = service.definition(
      "src/a.ts",
      CROSS_FILE.a.lastIndexOf("helper") + 2,
    );

    expect(rest).toEqual([]);
    expect(location?.path).toBe("src/b.ts");
    expect(location?.line).toBe(1);
    expect(location?.column).toBe(17);
    expect(CROSS_FILE.b.slice(location?.from, location?.to)).toBe("helper");
    service.dispose();
  });

  it("keeps the caller's path convention in locations", () => {
    const base = "/Users/me/app";
    const service = serviceForDocuments([
      [`${base}/src/a.ts`, CROSS_FILE.a],
      [`${base}/src/b.ts`, CROSS_FILE.b],
    ]);

    const [location] = service.definition(
      `${base}/src/a.ts`,
      CROSS_FILE.a.lastIndexOf("helper") + 2,
    );

    expect(location?.path).toBe(`${base}/src/b.ts`);
    service.dispose();
  });

  it("resolves the declared type of a value", () => {
    const a = 'import { helper, Widget } from "./b";\nconst label: Widget = helper();\nlabel;\n';
    const b =
      "export class Widget {}\nexport function helper(): Widget {\n  return new Widget();\n}\n";
    const service = serviceForDocuments([
      ["src/a.ts", a],
      ["src/b.ts", b],
    ]);

    const [location] = service.typeDefinition(
      "src/a.ts",
      a.lastIndexOf("label") + 1,
    );

    expect(location?.path).toBe("src/b.ts");
    expect(location?.line).toBe(1);
    expect(location?.column).toBe(14);
    service.dispose();
  });

  it("lists every reference to a symbol", () => {
    const text = "const label = 1;\nlabel;\nlabel;\n";
    const service = serviceFor(text);

    const locations = service.references("src/a.ts", text.indexOf("label") + 1);

    expect(locations.map((location) => location.line)).toEqual([1, 2, 3]);
    expect(locations.map((location) => location.column)).toEqual([7, 1, 1]);
    service.dispose();
  });

  it("does not offer library internals as navigation targets", () => {
    const text = 'const upper = "a".toUpperCase();\n';
    const service = serviceFor(text);

    expect(
      service.definition("src/a.ts", text.lastIndexOf("toUpperCase")),
    ).toEqual([]);
    service.dispose();
  });
});

describe("TypeScript rename", () => {
  it("edits declarations, imports and uses across open documents", () => {
    const service = serviceForDocuments([
      ["src/a.ts", CROSS_FILE.a],
      ["src/b.ts", CROSS_FILE.b],
    ]);

    const files = service.rename(
      "src/b.ts",
      CROSS_FILE.b.indexOf("helper") + 1,
      "run",
    );

    const byPath = new Map(files.map((file) => [file.path, file]));
    expect(applyEdits(CROSS_FILE.a, byPath.get("src/a.ts"))).toBe(
      'import { run } from "./b";\nrun();\n',
    );
    expect(applyEdits(CROSS_FILE.b, byPath.get("src/b.ts"))).toBe(
      "export function run() {}\n",
    );
    service.dispose();
  });

  it("refuses a name that is not a valid identifier", () => {
    const service = serviceForDocuments([["src/b.ts", CROSS_FILE.b]]);

    expect(() =>
      service.rename("src/b.ts", CROSS_FILE.b.indexOf("helper") + 1, "1x"),
    ).toThrow("valid identifier");
    service.dispose();
  });

  it("refuses a location that cannot be renamed", () => {
    const text = "const count = 1;";
    const service = serviceFor(text);

    expect(() => service.rename("src/a.ts", text.indexOf("1"), "value")).toThrow();
    service.dispose();
  });
});

describe("TypeScript code actions", () => {
  it("offers the spelling quick fix for a misspelled property", () => {
    const text = 'const widget = { name: "a" };\nwidget.nam;\n';
    const service = serviceFor(text);
    const start = text.indexOf("nam;");

    const actions = service.codeActions("src/a.ts", start, start + 3);

    const fix = actions.find(
      (action) => action.title === "Change spelling to 'name'",
    );
    expect(fix?.kind).toBe("quickfix");
    expect(applyEdits(text, fix?.edits.find((file) => file.path === "src/a.ts"))).toBe(
      'const widget = { name: "a" };\nwidget.name;\n',
    );
    service.dispose();
  });

  it("sorts imports and drops the duplicate statement", () => {
    const text =
      'import { helper } from "./b";\nimport { Widget } from "./b";\nconsole.log(helper, Widget);\n';
    const service = serviceForDocuments([
      ["src/a.ts", text],
      ["src/b.ts", CROSS_FILE.b],
    ]);

    const edits = service.organizeImports("src/a.ts");

    expect(applyEdits(text, edits.find((file) => file.path === "src/a.ts"))).toBe(
      'import { helper, Widget } from "./b";\nconsole.log(helper, Widget);\n',
    );
    service.dispose();
  });
});

describe("TypeScript workspace symbols", () => {
  it("searches open documents and skips library declarations", () => {
    const service = serviceForDocuments([
      ["src/a.ts", CROSS_FILE.a],
      ["src/b.ts", "export class Widget {}\nexport function helper(): Widget {\n  return new Widget();\n}\n"],
    ]);

    const symbols = service.workspaceSymbols("wid");

    expect(symbols.map((symbol) => symbol.name)).toContain("Widget");
    expect(symbols.every((symbol) => !symbol.path.includes("lib."))).toBe(true);
    expect(symbols.find((symbol) => symbol.name === "Widget")?.path).toBe(
      "src/b.ts",
    );
    service.dispose();
  });
});

describe("TypeScript inlay hints", () => {
  it("names parameters and return types", () => {
    const text = 'function greet(name: string) {}\ngreet("x");\n';
    const service = serviceFor(text);

    const hints = service.inlayHints("src/a.ts", 0, text.length);

    expect(hints).toEqual([
      {
        offset: text.indexOf(")") + 1,
        text: ": void",
        kind: "type",
        whitespaceBefore: true,
        whitespaceAfter: false,
      },
      {
        offset: text.lastIndexOf('"x"'),
        text: "name:",
        kind: "parameter",
        whitespaceBefore: false,
        whitespaceAfter: true,
      },
    ]);
    service.dispose();
  });
});

describe("TypeScript compiler options", () => {
  it("honours strict null checks from the project config", () => {
    const text = "const value: string = null;";

    const loose = serviceFor(text);
    expect(loose.diagnostics("src/a.ts")).toEqual([]);
    loose.dispose();

    const strict = serviceFor(text, "src/a.ts", {
      compilerOptions: { strict: true },
    });
    expect(strict.diagnostics("src/a.ts").map((item) => item.code)).toContain(
      2322,
    );
    strict.dispose();
  });
});
