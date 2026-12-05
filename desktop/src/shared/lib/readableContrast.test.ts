import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const SOURCE_ROOT = path.join(ROOT, "src");
const MOBILE_ROOT = path.join(SOURCE_ROOT, "features", "mobile");
const LOW_TEXT = /^text-content\/(?:[0-9]|[1-5][0-9])$/;
const LOW_PLACEHOLDER = /^placeholder:text-content\/(?:[0-9]|[1-5][0-9])$/;
const LOW_OPACITY = /^opacity-(?:30|35|40|45|50|55)$/;

type Violation = { file: string; line: number; detail: string };

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory())
      return absolute === MOBILE_ROOT ? [] : sourceFiles(absolute);
    if (
      !entry.name.endsWith(".tsx") ||
      /\.(?:test|spec)\.tsx$/.test(entry.name)
    )
      return [];
    return [absolute];
  });
}

function classText(
  expression: ts.Expression | undefined,
  declarations: Map<string, ts.Expression>,
  seen = new Set<string>(),
): string[] {
  if (!expression) return [];
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  )
    return [expression.text];
  if (ts.isTemplateExpression(expression)) {
    return [
      expression.head.text,
      ...expression.templateSpans.flatMap((span) => [
        span.literal.text,
        ...classText(span.expression, declarations, seen),
      ]),
    ];
  }
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression))
    return classText(expression.expression, declarations, seen);
  if (ts.isConditionalExpression(expression))
    return [
      ...classText(expression.whenTrue, declarations, seen),
      ...classText(expression.whenFalse, declarations, seen),
    ];
  if (
    ts.isBinaryExpression(expression) &&
    [
      ts.SyntaxKind.PlusToken,
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(expression.operatorToken.kind)
  )
    return [
      ...classText(expression.left, declarations, seen),
      ...classText(expression.right, declarations, seen),
    ];
  if (ts.isArrayLiteralExpression(expression))
    return expression.elements.flatMap((element) =>
      classText(element, declarations, seen),
    );
  if (ts.isObjectLiteralExpression(expression))
    return expression.properties.flatMap((property) => {
      if (ts.isPropertyAssignment(property))
        return classText(property.initializer, declarations, seen);
      if (ts.isShorthandPropertyAssignment(property))
        return classText(property.name, declarations, seen);
      if (ts.isSpreadAssignment(property))
        return classText(property.expression, declarations, seen);
      return [];
    });
  if (
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression)
  )
    return classText(expression.expression, declarations, seen);
  if (ts.isIdentifier(expression)) {
    if (seen.has(expression.text)) return [];
    const initializer = declarations.get(expression.text);
    if (!initializer) return [];
    const nextSeen = new Set(seen).add(expression.text);
    return classText(initializer, declarations, nextSeen);
  }
  if (ts.isCallExpression(expression)) {
    const callee =
      ts.isPropertyAccessExpression(expression.expression) ||
      ts.isElementAccessExpression(expression.expression)
        ? expression.expression.expression
        : expression.expression;
    return [
      ...classText(callee, declarations, seen),
      ...expression.arguments.flatMap((argument) =>
        classText(argument, declarations, seen),
      ),
    ];
  }
  return [];
}

function unconditionalClassText(
  expression: ts.Expression,
  declarations: Map<string, ts.Expression>,
  seen = new Set<string>(),
): string[] {
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  )
    return [expression.text];
  if (ts.isTemplateExpression(expression))
    return [
      expression.head.text,
      ...expression.templateSpans.flatMap((span) => [
        span.literal.text,
        ...unconditionalClassText(span.expression, declarations, seen),
      ]),
    ];
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression))
    return unconditionalClassText(expression.expression, declarations, seen);
  if (ts.isConditionalExpression(expression)) return [];
  if (ts.isBinaryExpression(expression)) {
    if (expression.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return [
        ...unconditionalClassText(expression.left, declarations, seen),
        ...unconditionalClassText(expression.right, declarations, seen),
      ];
    if (expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return unconditionalClassText(expression.left, declarations, seen);
    return [];
  }
  if (ts.isArrayLiteralExpression(expression))
    return expression.elements.flatMap((element) =>
      unconditionalClassText(element, declarations, seen),
    );
  if (ts.isObjectLiteralExpression(expression)) return [];
  if (
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression)
  )
    return [];
  if (ts.isIdentifier(expression)) {
    if (seen.has(expression.text)) return [];
    const initializer = declarations.get(expression.text);
    if (!initializer) return [];
    const nextSeen = new Set(seen).add(expression.text);
    return unconditionalClassText(initializer, declarations, nextSeen);
  }
  if (ts.isCallExpression(expression)) {
    if (
      ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === "join"
    )
      return unconditionalClassText(
        expression.expression.expression,
        declarations,
        seen,
      );
    const callee =
      ts.isPropertyAccessExpression(expression.expression) ||
      ts.isElementAccessExpression(expression.expression)
        ? expression.expression.expression
        : expression.expression;
    return [
      ...unconditionalClassText(callee, declarations, seen),
      ...expression.arguments.flatMap((argument) =>
        unconditionalClassText(argument, declarations, seen),
      ),
    ];
  }
  return [];
}

function attributesOf(node: ts.JsxElement | ts.JsxSelfClosingElement) {
  return ts.isJsxElement(node)
    ? node.openingElement.attributes
    : node.attributes;
}

function tagNameOf(node: ts.JsxElement | ts.JsxSelfClosingElement) {
  return ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName;
}

function attribute(
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  name: string,
) {
  return attributesOf(node).properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name,
  );
}

function isTrueAttribute(
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  name: string,
) {
  const initializer = attribute(node, name)?.initializer;
  if (!initializer) return attribute(node, name) != null;
  if (ts.isJsxExpression(initializer)) {
    const expression = initializer.expression;
    return expression?.kind === ts.SyntaxKind.TrueKeyword;
  }
  return initializer.text === "true";
}

function hasControlText(node: ts.JsxElement | ts.JsxSelfClosingElement) {
  return ["placeholder", "aria-label", "title", "value"].some((name) => {
    const initializer = attribute(node, name)?.initializer;
    if (!initializer) return false;
    if (ts.isStringLiteral(initializer))
      return initializer.text.trim().length > 0;
    return ts.isJsxExpression(initializer) && initializer.expression != null;
  });
}

function classes(
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  names = new Map<string, ts.Expression>(),
): string[] {
  const value = attribute(node, "className")?.initializer;
  if (!value) return [];
  if (ts.isStringLiteral(value)) return [value.text];
  if (ts.isJsxExpression(value) && value.expression)
    return classText(value.expression, names);
  return [];
}

function hasVisibleText(
  node: ts.Node,
  names = new Map<string, ts.Expression>(),
): boolean {
  if (ts.isJsxText(node)) return node.text.trim().length > 0;
  if (ts.isJsxExpression(node)) {
    const expression = node.expression;
    if (!expression) return false;
    if (ts.isStringLiteralLike(expression))
      return expression.text.trim().length > 0;
    if (ts.isNumericLiteral(expression)) return true;
    if (ts.isIdentifier(expression)) {
      return !["undefined", "null", "false"].includes(expression.text);
    }
    if (ts.isConditionalExpression(expression))
      return (
        hasVisibleText(expression.whenTrue) ||
        hasVisibleText(expression.whenFalse)
      );
    if (ts.isBinaryExpression(expression))
      return (
        hasVisibleText(expression.left) || hasVisibleText(expression.right)
      );
    if (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression)
    )
      return hasVisibleText(expression.expression);
    if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression))
      return hasVisibleText(expression, names);
    return true;
  }
  if (ts.isJsxElement(node)) {
    if (isTrueAttribute(node, "aria-hidden") || isTrueAttribute(node, "hidden"))
      return false;
    if (
      classes(node, names).some((value) =>
        value.split(/\s+/).includes("sr-only"),
      )
    )
      return false;
    return node.children.some((child) => hasVisibleText(child, names));
  }
  if (ts.isJsxSelfClosingElement(node)) return hasControlText(node);
  if (ts.isJsxFragment(node))
    return node.children.some((child) => hasVisibleText(child, names));
  return node.getChildren().some((child) => hasVisibleText(child, names));
}

function declarations(sourceFile: ts.SourceFile): Map<string, ts.Expression> {
  const result = new Map<string, ts.Expression>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    )
      result.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return result;
}

function analyzeSource(file: string, text: string): Violation[] {
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const names = declarations(sourceFile);
  const found: Violation[] = [];
  const visit = (node: ts.Node, hidden = false, disabled = false) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const nowHidden =
        hidden ||
        isTrueAttribute(node, "aria-hidden") ||
        isTrueAttribute(node, "hidden");
      const nowDisabled =
        disabled ||
        isTrueAttribute(node, "disabled") ||
        isTrueAttribute(node, "aria-disabled");
      const value = attribute(node, "className")?.initializer;
      const tokens =
        value && ts.isJsxExpression(value) && value.expression
          ? classText(value.expression, names).flatMap((text) =>
              text.split(/\s+/),
            )
          : classes(node).flatMap((text) => text.split(/\s+/));
      const opacityTokens =
        value && ts.isJsxExpression(value) && value.expression
          ? unconditionalClassText(value.expression, names).flatMap((text) =>
              text.split(/\s+/),
            )
          : classes(node).flatMap((text) => text.split(/\s+/));
      const low =
        tokens.find(
          (token) => LOW_TEXT.test(token) || LOW_PLACEHOLDER.test(token),
        ) ?? opacityTokens.find((token) => LOW_OPACITY.test(token));
      if (!nowHidden && !nowDisabled && low && hasVisibleText(node, names)) {
        const position = sourceFile.getLineAndCharacterOfPosition(
          node.getStart(),
        );
        found.push({
          file: path.relative(ROOT, file),
          line: position.line + 1,
          detail: `${tagNameOf(node).getText()} uses ${low}`,
        });
      }
      ts.forEachChild(node, (child) => visit(child, nowHidden, nowDisabled));
      return;
    }
    ts.forEachChild(node, (child) => visit(child, hidden, disabled));
  };
  visit(sourceFile);
  return found;
}

function violationsIn(file: string): Violation[] {
  return analyzeSource(file, fs.readFileSync(file, "utf8"));
}

describe("readable contrast scanner", () => {
  it("ignores bare aria-hidden text", () => {
    expect(
      analyzeSource(
        "fixture.tsx",
        '<span aria-hidden className="text-content/40">×</span>',
      ),
    ).toEqual([]);
  });

  it("checks placeholders and accessible names on self-closing controls", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      <input className="placeholder:text-content/40" placeholder="Search" />
      <button className="text-content/45" aria-label="Retry" />
    `,
    );
    expect(violations).toHaveLength(2);
  });

  it("does not treat a false disabled expression as disabled", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      <button disabled={false} className="text-content/50">Retry</button>
      <button aria-disabled={false} className="text-content/50">Retry</button>
    `,
    );
    expect(violations).toHaveLength(2);
  });

  it("checks controls that are only conditionally disabled", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      <button disabled={!onClick} className="text-content/50">Files</button>
      <input disabled={busy} className="placeholder:text-content/40" placeholder="Search" />
      <button disabled className="text-content/40">Unavailable</button>
      <button disabled={true} className="text-content/40">Unavailable</button>
      <button aria-disabled={true} className="text-content/40">Unavailable</button>
    `,
    );
    expect(
      violations.map((violation) => violation.detail),
      JSON.stringify(violations),
    ).toEqual([
      "button uses text-content/50",
      "input uses placeholder:text-content/40",
    ]);
  });

  it("checks dynamic-only text conservatively", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      '<span className="text-content/40">{formatLabel(item)}</span>',
    );
    expect(violations).toHaveLength(1);
  });

  it("covers very low text colors and intermediate opacity", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      <span className="text-content/25">Low</span>
      <input className="placeholder:text-content/20" placeholder="Search" />
      <div className="opacity-55">Dimmed</div>
    `,
    );
    expect(violations, JSON.stringify(violations)).toHaveLength(3);
  });

  it("resolves conditional, array, and object-backed class names", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      const tones = { low: "text-content/45", high: "text-content" } as const;
      const view = <span className={active && "text-content/40"}>Active</span>;
      const rows = <span className={["base", enabled ? "text-content/50" : ""].join(" ")}>Row</span>;
      const priority = <span className={tones.low}>Low</span>;
    `,
    );
    expect(violations, JSON.stringify(violations)).toHaveLength(3);
  });

  it("allows transient whole-element opacity but still checks readable text", () => {
    const violations = analyzeSource(
      "fixture.tsx",
      `
      <div className={dragging ? "opacity-40" : ""}>Dragging</div>
      <span className={active ? "text-content/40" : ""}>Active</span>
      <div className={\`opacity-40 \${active ? "text-content" : ""}\`}>Dimmed</div>
    `,
    );
    expect(
      violations.map((violation) => violation.detail),
      JSON.stringify(violations),
    ).toEqual(["span uses text-content/40", "div uses opacity-40"]);
  });
});

describe("readable text contrast", () => {
  it("limits the source policy to desktop surfaces", () => {
    const files = sourceFiles(SOURCE_ROOT);
    const mobileRoot = path.join(SOURCE_ROOT, "features", "mobile");
    expect(
      files.some(
        (file) =>
          file === mobileRoot || file.startsWith(`${mobileRoot}${path.sep}`),
      ),
    ).toBe(false);
    expect(files).toContain(
      path.join(SOURCE_ROOT, "features", "settings", "ui", "McpSettings.tsx"),
    );
  });

  it("does not use low-opacity content colors for readable JSX text", () => {
    const violations = sourceFiles(SOURCE_ROOT).flatMap(violationsIn);
    expect(
      violations,
      violations
        .map((item) => `${item.file}:${item.line} ${item.detail}`)
        .join("\n"),
    ).toEqual([]);
  }, 15_000);
});
