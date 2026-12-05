// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { newEditorPane, newFileTab } from "../../workspace/model/layout";
import { FilePane } from "./FilePane";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("./FileEditor", async () => {
  const React = await import("react");
  return {
    FileEditor: () =>
      React.createElement("div", { "data-shared-editor": true }, "Editor"),
  };
});
vi.mock("./BinaryFileView", async () => {
  const React = await import("react");
  return {
    BinaryFileView: () =>
      React.createElement("div", { "data-binary-view": true }, "Binary"),
  };
});

it("opens a PDF in the binary viewer instead of the text editor", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const file = newFileTab("/repo/docs/AbuzarCv.pdf", "/repo");
  const noop = () => {};
  const props: ComponentProps<typeof FilePane> = {
    pane: newEditorPane(file),
    focused: true,
    showTabs: false,
    dirtyFileIds: new Set(),
    fileErrorCounts: new Map(),
    sessions: [],
    onFocus: noop,
    onSelectFile: noop,
    onCloseFile: noop,
    onCloseOtherFiles: noop,
    onDirtyChange: noop,
    onErrorCountChange: noop,
    onReorderFiles: noop,
    onOpenFile: noop,
    onUpdatePlan: noop,
    onBuildPlan: noop,
  };
  await act(async () => root.render(createElement(FilePane, props)));
  expect(container.querySelector("[data-binary-view]")).not.toBeNull();
  expect(container.querySelector("[data-shared-editor]")).toBeNull();
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
