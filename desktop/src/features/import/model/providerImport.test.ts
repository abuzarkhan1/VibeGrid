import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  applyImport,
  fetchImportCatalog,
  filterImportCatalog,
  importAttachmentNotice,
  sortImportCatalog,
  type ImportCatalogEntry,
} from "./providerImport";

function entry(overrides: Partial<ImportCatalogEntry> = {}): ImportCatalogEntry {
  return {
    provider: "claude",
    providerId: "id-1",
    title: "Build the parser",
    cwd: "/Users/me/app",
    createdAt: 1,
    updatedAt: 100,
    archived: false,
    alreadyImported: false,
    ...overrides,
  };
}

beforeEach(() => {
  invoke.mockReset();
});

describe("filterImportCatalog", () => {
  it("returns every conversation for an empty query", () => {
    const entries = [entry(), entry({ providerId: "id-2" })];
    expect(filterImportCatalog(entries, "  ")).toEqual(entries);
  });

  it("matches the title case-insensitively", () => {
    const entries = [
      entry({ providerId: "a", title: "Build the parser" }),
      entry({ providerId: "b", title: "Write tests" }),
    ];
    expect(filterImportCatalog(entries, "PARSER").map((e) => e.providerId)).toEqual([
      "a",
    ]);
  });

  it("matches the project path", () => {
    const entries = [
      entry({ providerId: "a", cwd: "/Users/me/app" }),
      entry({ providerId: "b", cwd: "/tmp/other" }),
    ];
    expect(filterImportCatalog(entries, "me/app").map((e) => e.providerId)).toEqual([
      "a",
    ]);
  });

  it("returns nothing when no conversation matches", () => {
    expect(filterImportCatalog([entry()], "missing")).toEqual([]);
  });
});

describe("sortImportCatalog", () => {
  it("orders the most recently active conversation first", () => {
    const entries = [
      entry({ providerId: "old", updatedAt: 10 }),
      entry({ providerId: "new", updatedAt: 30 }),
      entry({ providerId: "mid", updatedAt: 20 }),
    ];
    expect(sortImportCatalog(entries).map((e) => e.providerId)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });

  it("does not mutate the input array", () => {
    const entries = [
      entry({ providerId: "old", updatedAt: 10 }),
      entry({ providerId: "new", updatedAt: 30 }),
    ];
    sortImportCatalog(entries);
    expect(entries.map((e) => e.providerId)).toEqual(["old", "new"]);
  });
});

describe("fetchImportCatalog", () => {
  it("asks the host for the provider catalog", async () => {
    invoke.mockResolvedValue([entry()]);
    const result = await fetchImportCatalog("claude");
    expect(invoke).toHaveBeenCalledWith("provider_import_catalog", {
      provider: "claude",
      accountId: null,
    });
    expect(result).toEqual([entry()]);
  });

  it("passes the selected account through", async () => {
    invoke.mockResolvedValue([]);
    await fetchImportCatalog("codex", "account-2");
    expect(invoke).toHaveBeenCalledWith("provider_import_catalog", {
      provider: "codex",
      accountId: "account-2",
    });
  });
});

describe("applyImport", () => {
  it("imports one conversation and returns the desktop session id", async () => {
    invoke.mockResolvedValue({
      sessionId: "import-1",
      alreadyImported: false,
      attachmentsImported: 0,
      attachmentsSkipped: 0,
    });
    const result = await applyImport("claude", "id-1");
    expect(invoke).toHaveBeenCalledWith("provider_import_apply", {
      provider: "claude",
      providerId: "id-1",
      accountId: null,
    });
    expect(result).toEqual({
      sessionId: "import-1",
      alreadyImported: false,
      attachmentsImported: 0,
      attachmentsSkipped: 0,
    });
  });
});

describe("importAttachmentNotice", () => {
  it("stays quiet when every attachment came through", () => {
    expect(
      importAttachmentNotice({ attachmentsImported: 3, attachmentsSkipped: 0 }),
    ).toBeNull();
    expect(
      importAttachmentNotice({ attachmentsImported: 0, attachmentsSkipped: 0 }),
    ).toBeNull();
  });

  it("reports skipped attachments in the singular and plural", () => {
    expect(
      importAttachmentNotice({ attachmentsImported: 0, attachmentsSkipped: 1 }),
    ).toBe("1 attachment could not be imported.");
    expect(
      importAttachmentNotice({ attachmentsImported: 0, attachmentsSkipped: 4 }),
    ).toBe("4 attachments could not be imported.");
  });

  it("names the images that did come through", () => {
    expect(
      importAttachmentNotice({ attachmentsImported: 1, attachmentsSkipped: 1 }),
    ).toBe("1 image imported. 1 attachment could not be imported.");
    expect(
      importAttachmentNotice({ attachmentsImported: 2, attachmentsSkipped: 3 }),
    ).toBe("2 images imported. 3 attachments could not be imported.");
  });
});
