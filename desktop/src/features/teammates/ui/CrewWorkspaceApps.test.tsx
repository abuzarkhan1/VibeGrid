// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { saveCrewLocale } from "../model/crewI18n";
import type { TeammateTask } from "../model/types";
import { CrewSharedTablesView } from "./CrewSharedTablesView";
import { CrewLibraryView } from "./CrewLibraryView";
import {
  CrewDashboardsView,
  type CrewDashboardItem,
} from "./CrewDashboardsView";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
  invoke: vi.fn(async () => []),
  isTauri: vi.fn(() => false),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([]);
  vi.mocked(isTauri).mockReturnValue(false);
  localStorage.clear();
  saveCrewLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setNativeInputValue(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    input instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("CrewWorkspaceApps (Shared Tables, Library & Agent Dashboards)", () => {
  it("supports Release Checklist table create, insert, inline update, and delete", async () => {
    vi.useFakeTimers();
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "teammates_tables_list") return [];
      if (cmd === "teammates_tables_rows_list") return [];
      return null;
    });

    await act(async () => {
      root!.render(createElement(CrewSharedTablesView));
    });

    const newTableBtn = [...container!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("New table"),
    );
    expect(newTableBtn).toBeDefined();
    act(() => {
      newTableBtn!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_tables_upsert",
      expect.objectContaining({
        table: expect.objectContaining({
          tableId: expect.any(String),
          name: expect.any(String),
        }),
      }),
    );

    const nameInput = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Table name"]',
    );
    if (nameInput) {
      act(() => {
        setNativeInputValue(nameInput, "Release Checklist");
      });
    }

    const addRowBtn = [...container!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add row"),
    );
    expect(addRowBtn).toBeDefined();
    act(() => {
      addRowBtn!.click();
    });
    expect(container!.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_tables_row_upsert",
      expect.objectContaining({
        row: expect.objectContaining({
          updatedBy: "You",
        }),
      }),
    );

    const firstCellInput = container!.querySelector<HTMLInputElement>("tbody tr input");
    expect(firstCellInput).not.toBeNull();
    vi.mocked(invoke).mockClear();
    act(() => {
      setNativeInputValue(firstCellInput!, "Run smoke suite");
      vi.advanceTimersByTime(350);
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_tables_row_upsert",
      expect.objectContaining({
        row: expect.objectContaining({
          dataJson: expect.stringContaining("Run smoke suite"),
        }),
      }),
    );

    const deleteBtn = container!.querySelector<HTMLButtonElement>("tbody tr button");
    expect(deleteBtn).not.toBeNull();
    act(() => {
      deleteBtn!.click();
    });
    expect(container!.querySelectorAll("tbody tr")).toHaveLength(0);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_tables_row_delete",
      expect.objectContaining({ rowId: expect.any(String) }),
    );
  });

  it("displays Crew Library storage breakdown bytes and visual proofs", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "teammates_library_storage_summary") {
        return { totalBytes: 2048, fileCount: 3 };
      }
      return null;
    });

    const tasks: TeammateTask[] = [
      {
        taskId: "t-proof",
        teammateId: "tm-qa",
        targetProjectCwd: "/repo",
        title: "Checkout visual proof",
        state: "completed",
        stoppedByUser: false,
        revision: 1,
        createdAt: 100,
        updatedAt: 200,
        progress: {
          visualProof: [
            {
              id: "vp-1",
              label: "Checkout After",
              path: "/tmp/proof.png",
              kind: "after",
              capturedAt: 200,
            },
          ],
        },
      },
    ];

    const onOpenTask = vi.fn();
    await act(async () => {
      root!.render(createElement(CrewLibraryView, { tasks, onOpenTask }));
      await Promise.resolve();
    });

    expect(container!.querySelector("[data-crew-library-view]")).not.toBeNull();
    expect(container!.textContent).toContain("3 files (2.0 KB)");
    expect(container!.textContent).toContain("Checkout After");
  });

  it("renders Agent Dashboards with sandboxed iframe, Last updated, Refresh button, and interval selector", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const onRefreshDashboard = vi.fn();
    const initialDashboards: CrewDashboardItem[] = [
      {
        dashboardId: "dash-1",
        dashboardKey: "tm-lead:ci-health",
        title: "CI Health",
        html: "<div>All green</div>",
        ownerTeammateId: "tm-lead",
        sourcePrompt: "Summarize CI pass rate",
        refreshIntervalMin: 15,
        updatedAt: Date.now() - 120_000,
      },
    ];

    await act(async () => {
      root!.render(
        createElement(CrewDashboardsView, {
          initialDashboards,
          ownerTeammateId: "tm-lead",
          onRefreshDashboard,
        }),
      );
    });

    const iframe = container!.querySelector("iframe");
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(container!.textContent).toContain("Last updated");

    const refreshBtn = [...container!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Refresh",
    );
    expect(refreshBtn).toBeDefined();
    act(() => {
      refreshBtn!.click();
    });
    expect(onRefreshDashboard).toHaveBeenCalledWith(initialDashboards[0]);

    const select = container!.querySelector<HTMLSelectElement>(
      'select[data-dashboard-refresh-select="dash-1"]',
    );
    expect(select).not.toBeNull();
    expect([...select!.options].map((o) => Number(o.value))).toEqual([0, 5, 15, 30, 60]);
    expect(select!.value).toBe("15");

    act(() => {
      setNativeInputValue(select!, "30");
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("teammates_dashboards_save", {
      dashboard: expect.objectContaining({
        dashboardId: "dash-1",
        dashboardKey: "tm-lead:ci-health",
        refreshIntervalMin: 30,
      }),
    });

    act(() => {
      saveCrewLocale("es");
    });
    expect(container!.textContent).toContain("Actualizar");
    expect(container!.textContent).toContain("Última actualización");
  });
});
