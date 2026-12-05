// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionForm } from "./QuestionForm";
import type {
  UserQuestionPrompt,
  UserQuestionReply,
} from "../model/userQuestion";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function prompt(multiSelect = false): UserQuestionPrompt {
  return {
    requestId: 7,
    questions: [
      {
        id: "colour",
        prompt: "Pick a colour",
        multiSelect,
        allowCustom: false,
        options: [
          { id: "red", label: "Red" },
          { id: "green", label: "Green" },
          { id: "blue", label: "Blue" },
        ],
      },
    ],
  };
}

function renderQuestion(
  onReply: (requestId: number, reply: UserQuestionReply) => void = vi.fn(),
  multiSelect = false,
) {
  act(() =>
    root.render(
      createElement(QuestionForm, {
        prompt: prompt(multiSelect),
        onReply,
      }),
    ),
  );
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
  );
}

function keyDown(target: Element, key: string) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

describe("QuestionForm keyboard navigation", () => {
  it("moves the highlighted option with arrow keys and selects it with Enter", () => {
    const onReply = vi.fn();
    const options = renderQuestion(onReply);

    expect(options[0].tabIndex).toBe(0);
    expect(options[1].tabIndex).toBe(-1);
    act(() => options[0].focus());

    keyDown(options[0], "ArrowDown");
    expect(document.activeElement).toBe(options[1]);
    expect(options[1].dataset.highlighted).toBe("true");
    expect(options[1].tabIndex).toBe(0);

    keyDown(options[1], "Enter");
    expect(options[1].getAttribute("aria-pressed")).toBe("true");

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    expect(onReply).toHaveBeenCalledWith(7, {
      kind: "answered",
      answers: { colour: ["green"] },
    });
  });

  it("wraps arrow navigation and supports Home and End", () => {
    const options = renderQuestion();
    act(() => options[0].focus());

    keyDown(options[0], "ArrowUp");
    expect(document.activeElement).toBe(options[2]);

    keyDown(options[2], "Home");
    expect(document.activeElement).toBe(options[0]);

    keyDown(options[0], "End");
    expect(document.activeElement).toBe(options[2]);
  });

  it("uses number keys to focus and select the matching option", () => {
    const options = renderQuestion();
    act(() => options[0].focus());

    keyDown(options[0], "3");

    expect(document.activeElement).toBe(options[2]);
    expect(options[2].getAttribute("aria-pressed")).toBe("true");
    expect(options[2].getAttribute("aria-keyshortcuts")).toBe("3");
  });

  it("toggles highlighted options for multi-select questions", () => {
    const options = renderQuestion(vi.fn(), true);
    act(() => options[0].focus());

    keyDown(options[0], "Enter");
    keyDown(options[0], "ArrowDown");
    keyDown(options[1], " ");

    expect(options[0].getAttribute("aria-pressed")).toBe("true");
    expect(options[1].getAttribute("aria-pressed")).toBe("true");

    keyDown(options[1], " ");
    expect(options[1].getAttribute("aria-pressed")).toBe("false");
  });
});

function twoQuestions(): UserQuestionPrompt {
  return {
    requestId: 9,
    questions: [
      {
        id: "colour",
        prompt: "Pick a colour",
        multiSelect: false,
        allowCustom: false,
        options: [
          { id: "red", label: "Red" },
          { id: "green", label: "Green" },
        ],
      },
      {
        id: "size",
        prompt: "Pick a size",
        multiSelect: false,
        allowCustom: false,
        options: [
          { id: "small", label: "Small" },
          { id: "large", label: "Large" },
        ],
      },
    ],
  };
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === label,
  );
  if (!match) throw new Error(`No button labelled ${label}`);
  return match;
}

function option(id: string): HTMLButtonElement {
  const match = container.querySelector<HTMLButtonElement>(
    `[data-question-option="${id}"]`,
  );
  if (!match) throw new Error(`No option ${id}`);
  return match;
}

describe("QuestionForm steps", () => {
  it("returns to the previous question with its answer and submits the change", () => {
    const onReply = vi.fn();
    act(() =>
      root.render(createElement(QuestionForm, { prompt: twoQuestions(), onReply })),
    );
    expect(container.textContent).not.toContain("Back");

    act(() => option("red").click());
    act(() => button("Continue").click());
    expect(container.textContent).toContain("Pick a size");

    act(() => button("Back").click());
    expect(container.textContent).toContain("Pick a colour");
    expect(option("red").getAttribute("aria-pressed")).toBe("true");

    act(() => option("green").click());
    act(() => button("Continue").click());
    act(() => option("large").click());
    act(() => button("Continue").click());

    expect(onReply).toHaveBeenCalledWith(9, {
      kind: "answered",
      answers: { colour: ["green"], size: ["large"] },
    });
  });
});

describe("QuestionForm recommended options", () => {
  function recommendedPrompt(): UserQuestionPrompt {
    return {
      requestId: 11,
      questions: [
        {
          id: "db",
          prompt: "Pick a database",
          multiSelect: false,
          allowCustom: false,
          options: [
            { id: "sqlite", label: "Use SQLite (Recommended)" },
            { id: "postgres", label: "Use Postgres" },
          ],
        },
      ],
    };
  }

  it("strips the suffix from the label, shows a badge, and still replies with the id", () => {
    const onReply = vi.fn();
    act(() =>
      root.render(
        createElement(QuestionForm, { prompt: recommendedPrompt(), onReply }),
      ),
    );

    const row = option("sqlite");
    expect(row.textContent).toContain("Use SQLite");
    expect(row.textContent).not.toContain("Recommended)");
    expect(
      row.querySelector("[data-question-recommended]")?.textContent,
    ).toBe("Recommended");
    expect(
      option("postgres").querySelector("[data-question-recommended]"),
    ).toBeNull();

    act(() => row.click());
    act(() => button("Continue").click());
    expect(onReply).toHaveBeenCalledWith(11, {
      kind: "answered",
      answers: { db: ["sqlite"] },
    });
  });
});

describe("QuestionForm docked key hints", () => {
  it("shows no hints without global shortcuts", () => {
    renderQuestion();
    expect(container.querySelector("[data-question-hints]")).toBeNull();
  });

  it("shows digit and Enter hints when docked to the composer", () => {
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply: vi.fn(),
          keyboardShortcuts: "global",
        }),
      ),
    );
    const hints = container.querySelector("[data-question-hints]");
    expect(hints).not.toBeNull();
    expect(
      Array.from(hints!.querySelectorAll("kbd")).map((kbd) => kbd.textContent),
    ).toEqual(["1–2", "↵"]);
    expect(hints!.textContent).toContain("pick");
    expect(hints!.textContent).toContain("next");
  });

  it("reads submit on the last question", () => {
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply: vi.fn(),
          keyboardShortcuts: "global",
        }),
      ),
    );
    act(() => option("red").click());
    act(() => button("Continue").click());
    expect(
      container.querySelector("[data-question-hints]")!.textContent,
    ).toContain("submit");
  });

  it("selects with a digit key and advances with Enter from outside the card", () => {
    const onReply = vi.fn();
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply,
          keyboardShortcuts: "global",
        }),
      ),
    );

    keyDown(document.body, "2");
    expect(option("green").getAttribute("aria-pressed")).toBe("true");

    keyDown(document.body, "Enter");
    expect(container.textContent).toContain("Pick a size");

    keyDown(document.body, "1");
    expect(option("small").getAttribute("aria-pressed")).toBe("true");
    act(() => button("Continue").click());
    expect(onReply).toHaveBeenCalledWith(9, {
      kind: "answered",
      answers: { colour: ["green"], size: ["small"] },
    });
  });

  it("ignores digits and Enter while typing in a text field", () => {
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply: vi.fn(),
          keyboardShortcuts: "global",
        }),
      ),
    );
    const input = document.createElement("input");
    container.append(input);

    keyDown(input, "2");
    keyDown(input, "Enter");

    expect(option("green").getAttribute("aria-pressed")).toBe("false");
    expect(container.textContent).toContain("Pick a colour");
    input.remove();
  });

  it("ignores shortcuts while the form is hidden", () => {
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply: vi.fn(),
          keyboardShortcuts: "global",
        }),
      ),
    );
    container.setAttribute("aria-hidden", "true");
    keyDown(document.body, "2");
    expect(option("green").getAttribute("aria-pressed")).toBe("false");
    container.removeAttribute("aria-hidden");
  });

  it("keeps local shortcuts working when the form has focus", () => {
    act(() =>
      root.render(
        createElement(QuestionForm, {
          prompt: twoQuestions(),
          onReply: vi.fn(),
          keyboardShortcuts: "global",
        }),
      ),
    );
    act(() => option("red").focus());
    keyDown(option("red"), "2");
    expect(option("green").getAttribute("aria-pressed")).toBe("true");
  });
});
