// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectFoldersDialog } from "./ProjectFoldersDialog";
import { loadProjectFolders } from "../model/projectFolders";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));

const CWD = "/work/main";

let container: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn>;

function render(folders: string[] = []) {
  if (folders.length > 0) {
    localStorage.setItem(
      "vibegrid.projectFolders.v1",
      JSON.stringify({ [CWD]: folders }),
    );
  }
  act(() => {
    root.render(
      createElement(ProjectFoldersDialog, {
        cwd: CWD,
        name: "main",
        onClose,
      }),
    );
  });
}

function dialog(): HTMLElement {
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

function button(label: string): HTMLButtonElement {
  const found = [...dialog().querySelectorAll("button")].find(
    (item) => item.textContent === label,
  );
  if (!found) throw new Error(`Button not rendered: ${label}`);
  return found;
}

function pathInput(): HTMLInputElement {
  return dialog().querySelector<HTMLInputElement>('input[aria-label="Folder path"]')!;
}

function typePath(value: string) {
  const input = pathInput();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function rowLabels(): string[] {
  return [...dialog().querySelectorAll("[data-folder-row]")].map(
    (row) => row.getAttribute("data-folder-row")!,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  onClose = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ProjectFoldersDialog", () => {
  it("lists the primary folder and saved additional folders", () => {
    render(["/work/api", "/work/web"]);
    expect(rowLabels()).toEqual(["/work/main", "/work/api", "/work/web"]);
    expect(dialog().textContent).toContain("Primary");
  });

  it("adds a typed absolute folder", () => {
    render();
    typePath("/work/api");
    act(() => button("Add").click());
    expect(rowLabels()).toEqual(["/work/main", "/work/api"]);
    expect(pathInput().value).toBe("");
  });

  it("adds a folder on Enter", () => {
    render();
    typePath("/work/api");
    act(() => {
      pathInput().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(rowLabels()).toEqual(["/work/main", "/work/api"]);
  });

  it("refuses a folder nested inside the primary", () => {
    render();
    typePath("/work/main/src");
    act(() => button("Add").click());
    expect(rowLabels()).toEqual(["/work/main"]);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain(
      "inside",
    );
  });

  it("refuses a duplicate folder", () => {
    render(["/work/api"]);
    typePath("/work/api");
    act(() => button("Add").click());
    expect(rowLabels()).toEqual(["/work/main", "/work/api"]);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain(
      "already",
    );
  });

  it("refuses a relative path", () => {
    render();
    typePath("relative/api");
    act(() => button("Add").click());
    expect(rowLabels()).toEqual(["/work/main"]);
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain(
      "absolute",
    );
  });

  it("removes an additional folder but never the primary", () => {
    render(["/work/api", "/work/web"]);
    const remove = dialog().querySelector<HTMLButtonElement>(
      'button[aria-label="Remove /work/api"]',
    )!;
    act(() => remove.click());
    expect(rowLabels()).toEqual(["/work/main", "/work/web"]);
    expect(
      dialog().querySelector('button[aria-label="Remove /work/main"]'),
    ).toBeNull();
  });

  it("persists the folders on Save and closes", () => {
    render(["/work/api"]);
    typePath("/work/web");
    act(() => button("Add").click());
    act(() => button("Save").click());
    expect(loadProjectFolders(CWD)).toEqual(["/work/api", "/work/web"]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clears the entry when every additional folder is removed", () => {
    render(["/work/api"]);
    act(() =>
      dialog()
        .querySelector<HTMLButtonElement>('button[aria-label="Remove /work/api"]')!
        .click(),
    );
    act(() => button("Save").click());
    expect(loadProjectFolders(CWD)).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not persist on Cancel", () => {
    render();
    typePath("/work/api");
    act(() => button("Add").click());
    act(() => button("Cancel").click());
    expect(loadProjectFolders(CWD)).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    render();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
describe("a project on another computer", () => {
  const KEY = "remote://env-1/home/me/app";
  const requests: { method: string; params: unknown }[] = [];
  let keep: string[] = [];

  beforeEach(async () => {
    requests.length = 0;
    keep = [];
    const { rememberRemoteProject } = await import(
      "../../connections/model/remoteProjects"
    );
    rememberRemoteProject("env-1", {
      id: "host-project",
      cwd: "/home/me/app",
      name: "app",
      folders: ["/home/me/lib"],
    });
    const tauri = await import("@tauri-apps/api/core");
    vi.mocked(tauri.invoke).mockImplementation(
      async (command: string, input?: unknown) => {
        const { method, params } = (input ?? {}) as {
          method?: string;
          params?: Record<string, unknown>;
        };
        // A project key names the environment; the request is addressed to the
        // connection record, so the machine list has to answer.
        if (command === "remote_machines")
          return [
            {
              id: "machine-1",
              name: "Studio",
              endpoint: "https://studio",
              environmentId: "env-1",
              kind: "url",
              ssh: null,
            },
          ];
        if (command !== "remote_request") return null;
        requests.push({ method: method!, params });
        if (method === "environment.describe")
          return { capabilities: ["projects.additionalFolders"] };
        if (method === "projects.setFolders") {
          keep = (params!.folders as string[]) ?? [];
          return {
            project: {
              id: "host-project",
              cwd: "/home/me/app",
              name: "app",
              folders: keep,
            },
          };
        }
        if (method === "projects.browse")
          return {
            path: (params?.path as string) ?? "/home/me/shared",
            parent: "/home/me",
            entries: [{ name: "shared", path: "/home/me/shared" }],
          };
        return null;
      },
    );
  });

  const renderRemote = () =>
    act(() => {
      root.render(
        createElement(ProjectFoldersDialog, {
          cwd: KEY,
          name: "app",
          onClose,
        }),
      );
    });

  it("lists the folders that computer grants, not a local copy", () => {
    renderRemote();
    const rows = [
      ...document.body.querySelectorAll<HTMLElement>("[data-folder-row]"),
    ].map((row) => row.dataset.folderRow);
    expect(rows).toEqual([KEY, "remote://env-1/home/me/lib"]);
    // The copy says the grant happens on that machine, not here.
    expect(document.body.textContent).toContain("granted on env-1 itself");
  });

  it("saves on that computer and closes only after it answers", async () => {
    renderRemote();
    await act(async () => {
      (document.body.querySelector('[aria-label="Remove remote://env-1/home/me/lib"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      [...document.body.querySelectorAll("button")]
        .find((element) => element.textContent === "Save")!
        .click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const saved = requests.find((call) => call.method === "projects.setFolders");
    expect(saved?.params).toEqual({ cwd: "/home/me/app", folders: [] });
    expect(onClose).toHaveBeenCalled();
  });

  it("browses that computer when adding a folder", async () => {
    renderRemote();
    await act(async () => {
      [...document.body.querySelectorAll("button")]
        .find((element) => element.textContent === "Browse…")!
        .click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(requests.some((call) => call.method === "projects.browse")).toBe(true);
    // The heading names the machine, not its environment id.
    expect(document.body.textContent).toContain("Choose a folder on Studio");
    // A subfolder is browsed into, and the folder being browsed is what "Add
    // this folder" adds, as a rail key under that machine.
    await act(async () => {
      [...document.body.querySelectorAll("button")]
        .find((element) => element.textContent === "shared")!
        .click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      [...document.body.querySelectorAll("button")]
        .find((element) => element.textContent === "Add this folder")!
        .click();
    });
    expect(
      [
        ...document.body.querySelectorAll<HTMLElement>("[data-folder-row]"),
      ].map((row) => row.dataset.folderRow),
    ).toEqual([KEY, "remote://env-1/home/me/lib", "remote://env-1/home/me/shared"]);
  });
});

it("says up front when that computer cannot store folders", async () => {
  const { rememberRemoteProject } = await import(
    "../../connections/model/remoteProjects"
  );
  // The machine list is cached per module, so this reuses the machine the
  // earlier test registered and only changes what that host advertises.
  rememberRemoteProject("env-1", {
    id: "old-host-project",
    cwd: "/home/me/old",
    name: "old",
  });
  const tauri = await import("@tauri-apps/api/core");
  vi.mocked(tauri.invoke).mockImplementation(
    async (command: string, input?: unknown) => {
      const { method } = (input ?? {}) as { method?: string };
      if (command === "remote_machines")
        return [
          {
            id: "machine-2",
            name: "Old box",
            endpoint: "https://old",
            environmentId: "env-1",
            kind: "url",
            ssh: null,
          },
        ];
      // An older host advertises sessions and nothing about project folders.
      if (method === "environment.describe") return { capabilities: ["sessions"] };
      return null;
    },
  );

  await act(async () => {
    root.render(
      createElement(ProjectFoldersDialog, {
        cwd: "remote://env-1/home/me/old",
        name: "old",
        onClose,
      }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(document.body.querySelector('[role="alert"]')?.textContent).toMatch(
    /does not support additional project folders/,
  );
  const save = [...document.body.querySelectorAll("button")].find(
    (element) => element.textContent === "Save",
  )!;
  expect(save.disabled).toBe(true);
});
