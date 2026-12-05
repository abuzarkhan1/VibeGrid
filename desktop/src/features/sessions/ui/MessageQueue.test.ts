// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { vibeSessionCompletionMessage } from "../../vibes/model/vibeSessionCompletion";
import { MessageQueue } from "./MessageQueue";

it("labels a pending completion and offers removal without editing or steering it", () => {
  const message = vibeSessionCompletionMessage({
    sessionId: "worker",
    requestId: "app-mono-monitor",
    project: "/code/project",
    prompt: "Review",
    session: undefined,
    outcome: { status: "completed", text: "Done" },
  });
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    createElement(MessageQueue, {
      messages: [message],
      onSteer: vi.fn(),
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      variant: "messages",
    }),
  );
  expect(container.textContent).toContain("Session completed: Agent session");
  expect(container.textContent).not.toContain(
    "VibeGrid completion notification",
  );
  expect(container.textContent).not.toContain("Steer");
  expect(
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Edit queued message"]',
    )?.disabled,
  ).toBe(true);
  expect(
    container.querySelector('[aria-label="Remove queued message"]'),
  ).not.toBeNull();
});

it("labels an app goal continuation without showing its prompt", () => {
  const markup = renderToStaticMarkup(
    createElement(MessageQueue, {
      messages: [
        {
          id: "goal-1",
          text: "Continue working toward the active session goal. Verify every requirement.",
          attachments: [],
          goalContinuation: true,
        },
      ],
    }),
  );
  expect(markup).toContain("Goal continuation");
  expect(markup).not.toContain("Continue working toward");
});

it("labels a combined report without exposing the app prompt", () => {
  const message = vibeSessionCompletionMessage({
    sessionId: "worker",
    requestId: "request",
    project: "/code/project",
    prompt: "Review",
    outcome: { status: "completed", text: "Done" },
  });
  message.monoSessionCompletion!.sessionCount = 3;
  const markup = renderToStaticMarkup(
    createElement(MessageQueue, { messages: [message] }),
  );
  expect(markup).toContain("3 sessions finished");
  expect(markup).not.toContain("VibeGrid completion notification");
});

it("explains why queued work waits and offers accessible ordering controls", () => {
  const messages = [
    { id: "one", text: "First", attachments: [] },
    { id: "two", text: "Second", attachments: [] },
  ];
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    createElement(MessageQueue, {
      messages,
      busy: true,
      onMove: vi.fn(),
      onSteer: vi.fn(),
    }),
  );
  expect(container.textContent).toContain("Waiting for current task");
  const up = container.querySelectorAll<HTMLButtonElement>(
    '[aria-label="Move queued message up"]',
  );
  const down = container.querySelectorAll<HTMLButtonElement>(
    '[aria-label="Move queued message down"]',
  );
  expect(up[0].disabled).toBe(true);
  expect(up[1].disabled).toBe(false);
  expect(down[1].disabled).toBe(true);
  expect(container.textContent).toContain("Steer");
});

it("distinguishes a failed queue from an ordinary paused queue", () => {
  const message = {
    id: "one",
    text: "First",
    attachments: [],
    error: "Offline",
  };
  const markup = renderToStaticMarkup(
    createElement(MessageQueue, {
      messages: [message],
      status: "paused",
      onResume: vi.fn(),
    }),
  );
  expect(markup).toContain("Offline");
  expect(markup).toContain("Retry");
});
