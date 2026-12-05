// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfFileView } from "./PdfFileView";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n");

const actions = vi.hoisted(() => ({
  openPathWithDefaultApp: vi.fn(async () => {}),
  loadPdfDocument: vi.fn(),
  pageSize: vi.fn(async () => ({ width: 300, height: 400 })),
  render: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock("../../../platform/tauri/fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../platform/tauri/fs")>()),
  openPathWithDefaultApp: actions.openPathWithDefaultApp,
}));

vi.mock("../model/pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model/pdf")>()),
  loadPdfDocument: actions.loadPdfDocument,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  actions.loadPdfDocument.mockResolvedValue({
    pageCount: 3,
    pageSize: actions.pageSize,
    render: actions.render,
    destroy: actions.destroy,
  });
  actions.render.mockImplementation(() => ({
    promise: Promise.resolve(),
    cancel: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
}

async function renderPdf(path = "/repo/spec.pdf") {
  await act(async () => {
    root.render(
      createElement(PdfFileView, { path, cwd: "/repo", bytes: PDF_BYTES }),
    );
  });
  await flush();
}

function button(label: string): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>(
    `[aria-label="${label}"]`,
  )!;
}

function textButton(label: string): HTMLButtonElement {
  return [...container.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  )!;
}

describe("PdfFileView pages", () => {
  it("renders the first page with navigation state", async () => {
    await renderPdf();

    const canvas = container.querySelector("canvas");
    expect(canvas).not.toBeNull();
    expect(container.textContent).toContain("1 / 3");
    expect(button("Previous page").disabled).toBe(true);
    expect(button("Next page").disabled).toBe(false);
    expect(actions.render).toHaveBeenCalledWith(1, canvas, 1);
  });

  it("turns pages from the toolbar", async () => {
    await renderPdf();

    await act(async () => button("Next page").click());
    await flush();
    expect(container.textContent).toContain("2 / 3");
    expect(actions.render).toHaveBeenLastCalledWith(
      2,
      expect.any(HTMLCanvasElement),
      1,
    );

    await act(async () => button("Next page").click());
    await flush();
    expect(container.textContent).toContain("3 / 3");
    expect(button("Next page").disabled).toBe(true);

    await act(async () => button("Previous page").click());
    await flush();
    expect(container.textContent).toContain("2 / 3");
  });

  it("turns pages with the arrow and page keys", async () => {
    await renderPdf();
    const scroller = container.querySelector<HTMLElement>(
      "[data-pdf-scroller]",
    )!;
    expect(document.activeElement).toBe(scroller);

    const press = async (key: string) => {
      let event!: KeyboardEvent;
      await act(async () => {
        event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        });
        scroller.dispatchEvent(event);
      });
      await flush();
      return event;
    };

    expect((await press("ArrowRight")).defaultPrevented).toBe(true);
    expect(container.textContent).toContain("2 / 3");
    await press("PageDown");
    expect(container.textContent).toContain("3 / 3");
    await press("ArrowLeft");
    expect(container.textContent).toContain("2 / 3");
    await press("PageUp");
    expect(container.textContent).toContain("1 / 3");
  });
});

describe("PdfFileView zoom", () => {
  it("zooms in steps and fits the page width", async () => {
    await renderPdf();

    await act(async () => button("Zoom in").click());
    await flush();
    expect(container.textContent).toContain("125%");
    expect(actions.render).toHaveBeenLastCalledWith(
      1,
      expect.any(HTMLCanvasElement),
      1.25,
    );

    await act(async () => button("Zoom out").click());
    await flush();
    expect(container.textContent).toContain("100%");

    const scroller = container.querySelector<HTMLElement>(
      "[data-pdf-scroller]",
    )!;
    Object.defineProperty(scroller, "clientWidth", { value: 632 });
    await act(async () => button("Fit page").click());
    await flush();
    expect(container.textContent).toContain("Fit");
    expect(actions.render).toHaveBeenLastCalledWith(
      1,
      expect.any(HTMLCanvasElement),
      2,
    );
  });
});

describe("PdfFileView failures", () => {
  it("explains a password-protected document and opens it externally", async () => {
    const error = new Error("Password required");
    error.name = "PasswordException";
    actions.loadPdfDocument.mockRejectedValueOnce(error);
    await renderPdf();

    expect(container.querySelector("canvas")).toBeNull();
    expect(container.textContent).toContain("password-protected");
    expect(container.textContent).not.toContain("Retry");

    await act(async () => textButton("Open externally").click());
    expect(actions.openPathWithDefaultApp).toHaveBeenCalledWith(
      "/repo/spec.pdf",
    );
  });

  it("reports a damaged file and retries", async () => {
    actions.loadPdfDocument.mockRejectedValueOnce({
      name: "InvalidPDFException",
    });
    await renderPdf();
    expect(container.textContent).toContain("not a valid PDF");

    await act(async () => textButton("Retry").click());
    await flush();
    expect(container.querySelector("canvas")).not.toBeNull();
    expect(container.textContent).toContain("1 / 3");
  });

  it("does not offer a local app for remote documents", async () => {
    actions.loadPdfDocument.mockRejectedValueOnce(new Error("boom"));
    await renderPdf("remote://env/repo/spec.pdf");

    expect(container.textContent).toContain("Couldn’t open");
    expect(container.textContent).not.toContain("Open externally");
  });

  it("destroys the document when closed", async () => {
    await renderPdf();
    act(() => root.render(null));
    expect(actions.destroy).toHaveBeenCalledOnce();
  });
});
