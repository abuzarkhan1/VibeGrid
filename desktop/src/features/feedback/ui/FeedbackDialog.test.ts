// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackDialog } from "./FeedbackDialog";
import { submitFeedback } from "../model/feedback";

vi.mock("../model/feedback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../model/feedback")>();
  return { ...actual, submitFeedback: vi.fn() };
});

let container: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(submitFeedback).mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  onClose = vi.fn();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () =>
    root.render(
      createElement(FeedbackDialog, {
        open: true,
        context: { provider: "claude", messageCount: 3 },
        onClose,
      }),
    ),
  );
}

const submitButton = () =>
  [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Submit" || button.textContent === "Sending…",
  );
const pills = () => [...document.querySelectorAll("[aria-label='Feedback category'] button")];
const details = () =>
  document.querySelector("textarea[aria-label='Feedback details']") as HTMLTextAreaElement;

async function typeDetails(value: string) {
  const field = details();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("FeedbackDialog", () => {
  it("links analytics only after explicit per-report consent", async () => {
    localStorage.setItem("vibegrid.analytics.v1", JSON.stringify({enabled:true,id:"installation",key:"secret",queue:[]}));
    vi.mocked(submitFeedback).mockResolvedValue(undefined);
    await render();
    const checkbox = document.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    await act(async () => checkbox.click());
    await typeDetails("Please investigate");
    await act(async () => submitButton()!.click());
    expect(submitFeedback).toHaveBeenCalledWith(expect.objectContaining({installation:{installationId:"installation",installationKey:"secret"}}));
  });
  it("offers diagnostic attachments only with contact consent", async () => {
    localStorage.setItem("vibegrid.analytics.v1", JSON.stringify({enabled:true,id:"installation",key:"secret",queue:[]}));
    await render();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    const checkboxes = [...document.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    // The first checkbox links analytics; the second is contact consent.
    await act(async () => checkboxes[1].click());
    const upload = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(upload).not.toBeNull();
    expect(upload.disabled).toBe(false);
  });
  it("opens on VibeGrid's categories with an empty, disabled form", async () => {
    await render();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Share feedback");
    expect(pills().map((pill) => pill.textContent)).toEqual([
      "+Bug",
      "+Session",
      "+UI",
      "+Performance",
      "+Idea",
      "+Other",
    ]);
    expect(pills().every((pill) => pill.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(details().maxLength).toBe(5000);
    expect(document.body.textContent).toContain(
      "Diagnostics include app version, OS, provider/model, modes, and session state — never prompts, messages, paths, or logs.",
    );
    expect(submitButton()!.disabled).toBe(true);
  });

  it("toggles a category and sends the report, then confirms it was sent", async () => {
    vi.mocked(submitFeedback).mockResolvedValue(undefined);
    await render();
    await act(async () => pills()[0].click());
    expect(pills()[0].textContent).toBe("−Bug");
    expect(pills()[0].getAttribute("aria-pressed")).toBe("true");
    await typeDetails("  The picker is stale.  ");
    expect(submitButton()!.disabled).toBe(false);
    await act(async () => submitButton()!.click());
    expect(submitFeedback).toHaveBeenCalledWith({
      category: "bug",
      details: "The picker is stale.",
      context: { provider: "claude", messageCount: 3 },
    });
    expect(document.body.textContent).toContain("Feedback sent");
    expect(document.body.textContent).toContain("Thanks for helping make VibeGrid better.");
    expect(onClose).not.toHaveBeenCalled();
    const done = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Done",
    );
    await act(async () => done!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the report on screen with the delivery error and lets it be retried", async () => {
    vi.mocked(submitFeedback).mockRejectedValue("Too many reports today.");
    await render();
    await typeDetails("Still broken.");
    await act(async () => submitButton()!.click());
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(
      "Could not send feedback. Too many reports today.",
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(submitButton()!.disabled).toBe(false);
    expect(details().value).toBe("Still broken.");
  });

  it("locks the close affordances while the report is in flight", async () => {
    let resolve: () => void = () => {};
    vi.mocked(submitFeedback).mockImplementation(
      () => new Promise<void>((done) => (resolve = done)),
    );
    await render();
    await typeDetails("Waiting on the wire.");
    await act(async () => submitButton()!.click());
    expect(submitButton()!.textContent).toBe("Sending…");
    expect(submitButton()!.disabled).toBe(true);
    expect(document.querySelector("button[aria-label='Close']")).toBeNull();
    await act(async () => resolve());
    expect(document.body.textContent).toContain("Feedback sent");
  });
});
