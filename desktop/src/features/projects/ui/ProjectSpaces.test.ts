// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pathKey } from "../../../shared/lib/paths";
import {
  saveProjectGroupAssignments,
  saveProjectGroups,
} from "../model/projectGroups";
import { loadSpacesUi } from "../model/spaces";
import { ProjectRail } from "../../../app/shell/ProjectRail";
import { useProjectDiffStats } from "../../source-control/hooks/useProjectDiffStats";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (path: string) => path,
}));
vi.mock("../../source-control/hooks/useProjectDiffStats", () => ({
  useProjectDiffStats: vi.fn(() => null),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(useProjectDiffStats).mockClear();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const RECENTS = [
  { path: "/work/a1", openedAt: 1 },
  { path: "/work/b1", openedAt: 2 },
];

async function renderRail(onSelectProject = vi.fn()) {
  await act(async () =>
    root.render(
      createElement(ProjectRail, {
        visible: true,
        cwd: "/work/a1",
        recents: RECENTS,
        onSelectProject,
        onOpenProject: vi.fn(),
      }),
    ),
  );
  return onSelectProject;
}

function button(label: string): HTMLButtonElement {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find(
    (item) =>
      item.getAttribute("aria-label") === label || item.textContent === label,
  );
  expect(found, label).toBeDefined();
  return found!;
}

function groupOrder(): string[] {
  return [...container.querySelectorAll<HTMLElement>("[data-project-group]")].map(
    (element) => element.dataset.projectGroup!,
  );
}

function seedGroups() {
  saveProjectGroups([
    { id: "a", name: "Alpha", collapsed: false },
    { id: "b", name: "Beta", collapsed: false },
  ]);
  saveProjectGroupAssignments({
    [pathKey("/work/a1")]: "a",
    [pathKey("/work/b1")]: "b",
  });
}

function activate(name: string) {
  act(() => button(`${name} group options`).click());
  act(() => button("Set as active space").click());
}

describe("rail spaces", () => {
  it("moves the active space to the front and marks it", async () => {
    seedGroups();
    await renderRail();
    expect(groupOrder()).toEqual(["a", "b"]);

    activate("Beta");

    expect(groupOrder()).toEqual(["b", "a"]);
    expect(
      container.querySelector('[data-project-group="b"] [data-active-space]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-project-group="a"] [data-active-space]'),
    ).toBeNull();
  });

  it("restores the last project when switching back to a space", async () => {
    seedGroups();
    const onSelectProject = await renderRail();

    activate("Alpha");
    act(() => button("a1").click());
    expect(onSelectProject).toHaveBeenLastCalledWith("/work/a1");

    activate("Beta");
    act(() => button("b1").click());
    expect(onSelectProject).toHaveBeenLastCalledWith("/work/b1");

    activate("Alpha");
    expect(onSelectProject).toHaveBeenLastCalledWith("/work/a1");
  });

  it("clears the active space and prunes its memory when the space is deleted", async () => {
    seedGroups();
    await renderRail();

    activate("Alpha");
    act(() => button("a1").click());
    expect(loadSpacesUi().activeSpaceId).toBe("a");
    expect(loadSpacesUi().lastProjectIdBySpace.a).toBe(pathKey("/work/a1"));

    act(() => button("Alpha group options").click());
    await act(async () => {
      button("Delete group").click();
    });

    expect(loadSpacesUi().activeSpaceId).toBeNull();
    expect(loadSpacesUi().lastProjectIdBySpace.a).toBeUndefined();
  });
});