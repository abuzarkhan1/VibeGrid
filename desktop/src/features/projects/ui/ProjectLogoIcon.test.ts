// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectLogoIcon } from "./ProjectLogoIcon";

vi.mock("../model/projectLogos", () => ({
  projectLogoSrc: (path: string | null) => (path ? `asset://${path}` : null),
}));

let container: HTMLDivElement;
let root: Root;
function render(path: string | null) {
  act(() =>
    root.render(
      createElement(ProjectLogoIcon, { path, className: "size-3.5" }),
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("frames a saved logo with the plain hairline ring", () => {
  render("/app-data/logos/project.png");
  const image = container.querySelector("img")!;
  expect(image.getAttribute("src")).toBe("asset:///app-data/logos/project.png");
  expect(image.classList).toContain("rounded-[3px]");
  expect(image.classList).toContain("ring-1");
  expect(image.classList).toContain("ring-content/15");
});

it("draws the fallback icon without a logo frame", () => {
  render(null);
  expect(container.querySelector("img")).toBeNull();
  expect(container.innerHTML).not.toContain("ring-1");
});
