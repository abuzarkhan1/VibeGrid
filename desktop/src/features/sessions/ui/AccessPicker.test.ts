// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { runtimeModeHint, type HarnessId } from "../model/session";
import { AccessPicker } from "./AccessPicker";

const html = (harness?: HarnessId) =>
  renderToStaticMarkup(
    createElement(AccessPicker, {
      harness,
      value: "supervised",
      onChange: () => undefined,
    }),
  );

it.each(["pi", "omp", "fx"] as const)("shows %s as always full access", (harness) => {
  expect(html(harness)).toContain("Always full access");
  expect(html(harness)).not.toContain("<button");
});

it("keeps the picker where access is enforced", () => {
  expect(html("claude")).toContain("Supervised");
  expect(html()).toContain("Supervised");
});

it("only promises an AI reviewer where there is one", () => {
  expect(runtimeModeHint("auto", "codex")).toContain("AI reviewer can");
  for (const harness of ["cursor", "hermes", "opencode", "kimi"] as const)
    expect(runtimeModeHint("auto", harness)).toContain("No AI reviewer");
});
