// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  QuickProjectIcon,
  loadQuickProjectAppearance,
} from "./QuickProjectIcon";
import { projectKey } from "../../../shared/lib/paths";

vi.mock("../../projects/model/projectLogos", () => ({
  projectLogoSrc: (path: string | null) => (path ? `asset://${path}` : null),
}));

const path = "/Users/me/code/agent-terminal";
let container: HTMLDivElement;
let root: Root;
let appearance: ReturnType<typeof loadQuickProjectAppearance>;
function render() {
  act(() =>
    root.render(
      createElement(QuickProjectIcon, {
        projectPath: path,
        appearance,
        className: "size-4",
      }),
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  appearance = { logos: {}, colors: {}, customColors: {} };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("renders a color dot instead of trying to load a project directory as an image", () => {
  render();
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("[data-project-dot]")).not.toBeNull();
});

it("uses the project's saved color", () => {
  appearance.customColors[projectKey(path)] = "#ff0000";
  render();
  // happy-dom keeps an inline hex value as written, where a browser
  // normalizes it; both mean the saved colour reached the dot.
  expect(["#ff0000", "rgb(255, 0, 0)"]).toContain(
    container.querySelector<HTMLElement>("[data-project-dot]")?.style
      .backgroundColor,
  );
});

it("loads only saved logos and falls back to the dot if the image fails", () => {
  appearance.logos[projectKey(path)] = "/app-data/logos/project.png";
  render();
  const image = container.querySelector("img")!;
  expect(image.getAttribute("src")).toBe("asset:///app-data/logos/project.png");
  expect(image.classList).toContain("rounded-[3px]");
  expect(image.classList).toContain("ring-1");
  expect(image.classList).toContain("ring-content/15");
  act(() => image.dispatchEvent(new Event("error")));
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("[data-project-dot]")).not.toBeNull();
  appearance = { ...appearance };
  render();
  expect(container.querySelector("img")).not.toBeNull();
});
