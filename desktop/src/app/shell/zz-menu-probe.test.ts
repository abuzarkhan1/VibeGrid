// @vitest-environment happy-dom
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));

import { useProjectMenu } from "./useProjectMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function Harness() {
  const menu = useProjectMenu({ onRemoveProject: () => {} });
  const opened = useRef(false);
  if (!opened.current) {
    opened.current = true;
    menu.open("/tmp/probe-project", 24, 24);
  }
  return createElement("div", null, menu.element);
}

describe("project menu probe", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
  });

  it("renders the project menu without throwing", () => {
    act(() => root!.render(createElement(Harness)));
    expect(document.body.textContent).toContain("Project logo");
  });
});
