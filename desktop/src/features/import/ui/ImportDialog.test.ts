// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImportDialog } from "./ImportDialog";
import type { ImportCatalogEntry } from "../model/providerImport";

const fetchImportCatalog = vi.hoisted(() => vi.fn());
const applyImport = vi.hoisted(() => vi.fn());
vi.mock("../model/providerImport", async () => {
  const actual = await vi.importActual<
    typeof import("../model/providerImport")
  >("../model/providerImport");
  return { ...actual, fetchImportCatalog, applyImport };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchImportCatalog.mockReset();
  applyImport.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function entry(overrides: Partial<ImportCatalogEntry> = {}): ImportCatalogEntry {
  return {
    provider: "claude",
    providerId: "p1",
    title: "Refactor the parser",
    cwd: "/Users/example/Desktop/vibegrid",
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now() - 3_600_000,
    archived: false,
    alreadyImported: false,
    ...overrides,
  };
}

async function renderDialog(props: { accountId?: string } = {}) {
  const onClose = vi.fn();
  const onImported = vi.fn();
  await act(async () => {
    root.render(createElement(ImportDialog, { onClose, onImported, ...props }));
  });
  await act(async () => {});
  return { onClose, onImported };
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(
    document.body.querySelectorAll<HTMLButtonElement>("button"),
  ).find((candidate) => candidate.textContent === label);
  if (!found) throw new Error(`No button labelled "${label}"`);
  return found;
}

function typeSearch(value: string) {
  const input = document.body.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("No search input");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ImportDialog", () => {
  it("lists the provider catalog with title and project path", async () => {
    fetchImportCatalog.mockResolvedValue([entry()]);
    await renderDialog();
    expect(fetchImportCatalog).toHaveBeenCalledWith("claude", undefined);
    expect(document.body.textContent).toContain("Refactor the parser");
    expect(document.body.textContent).toContain("~/Desktop/vibegrid");
  });

  it("reloads the catalog when the provider tab changes", async () => {
    fetchImportCatalog.mockResolvedValue([]);
    await renderDialog();
    await act(async () => button("Codex").click());
    expect(fetchImportCatalog).toHaveBeenLastCalledWith("codex", undefined);
  });

  it("forwards the account id to the catalog and apply calls", async () => {
    fetchImportCatalog.mockResolvedValue([entry()]);
    applyImport.mockResolvedValue({
      sessionId: "import-1",
      alreadyImported: false,
      attachmentsImported: 0,
      attachmentsSkipped: 0,
    });
    await renderDialog({ accountId: "acct-9" });
    expect(fetchImportCatalog).toHaveBeenCalledWith("claude", "acct-9");
    await act(async () => button("Import").click());
    expect(applyImport).toHaveBeenCalledWith("claude", "p1", "acct-9");
  });

  it("filters the list by title or path", async () => {
    fetchImportCatalog.mockResolvedValue([
      entry({ providerId: "a", title: "Refactor the parser" }),
      entry({
        providerId: "b",
        title: "Write release notes",
        cwd: "/Users/example/Desktop/other",
      }),
    ]);
    await renderDialog();
    await act(async () => typeSearch("release"));
    expect(document.body.textContent).toContain("Write release notes");
    expect(document.body.textContent).not.toContain("Refactor the parser");
  });

  it("imports a conversation and opens the new session", async () => {
    fetchImportCatalog.mockResolvedValue([entry()]);
    applyImport.mockResolvedValue({
      sessionId: "import-123",
      alreadyImported: false,
      attachmentsImported: 0,
      attachmentsSkipped: 0,
    });
    const { onClose, onImported } = await renderDialog();
    await act(async () => button("Import").click());
    expect(applyImport).toHaveBeenCalledWith("claude", "p1", undefined);
    expect(onImported).toHaveBeenCalledWith("import-123");
    expect(onClose).toHaveBeenCalled();
  });

  it("stays open with an honest line when attachments were left out", async () => {
    fetchImportCatalog.mockResolvedValue([entry()]);
    applyImport.mockResolvedValue({
      sessionId: "import-123",
      alreadyImported: false,
      attachmentsImported: 2,
      attachmentsSkipped: 1,
    });
    const { onClose, onImported } = await renderDialog();
    await act(async () => button("Import").click());
    expect(onImported).toHaveBeenCalledWith("import-123");
    expect(onClose).not.toHaveBeenCalled();
    const status = document.body.querySelector('[role="status"]');
    expect(status?.textContent).toBe(
      "2 images imported. 1 attachment could not be imported.",
    );
    await act(async () => button("Done").click());
    expect(onClose).toHaveBeenCalled();
  });

  it("opens an already-imported conversation without duplicating it", async () => {
    fetchImportCatalog.mockResolvedValue([entry({ alreadyImported: true })]);
    applyImport.mockResolvedValue({
      sessionId: "import-existing",
      alreadyImported: true,
    });
    const { onImported } = await renderDialog();
    expect(document.body.textContent).toContain("Imported");
    await act(async () => button("Open").click());
    expect(onImported).toHaveBeenCalledWith("import-existing");
  });

  it("shows an error when the catalog cannot load", async () => {
    fetchImportCatalog.mockRejectedValue(new Error("Provider folder not found"));
    await renderDialog();
    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Provider folder not found");
  });

  it("shows an empty state when the provider has no conversations", async () => {
    fetchImportCatalog.mockResolvedValue([]);
    await renderDialog();
    expect(document.body.textContent).toContain("No conversations found");
  });

  it("closes on Escape", async () => {
    fetchImportCatalog.mockResolvedValue([]);
    const { onClose } = await renderDialog();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(onClose).toHaveBeenCalled();
  });
});