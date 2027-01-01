// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UsageLimitNotice } from "./UsageLimitNotice";

const openUrl = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = (props: Parameters<typeof UsageLimitNotice>[0]) =>
  act(async () => root.render(createElement(UsageLimitNotice, props)));
const button = (name: string) =>
  [...container.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(name),
  );

it("says credits ran out and opens the balance page", async () => {
  const url = "https://example.test/usage";
  await render({ limit: { outOfCredits: true }, balanceUrl: url });
  expect(container.textContent).toContain("Credits used up");
  await act(async () => button("Check balance")!.click());
  expect(openUrl).toHaveBeenCalledWith(url);

  await render({
    limit: { outOfCredits: true },
    balanceUrl: url,
    variant: "mono",
    providerName: "WorkBuddy Code",
  });
  expect(container.textContent).toContain("WorkBuddy Code credits used up");
  expect(button("Check balance")).toBeDefined();
});

it("keeps the plain limit notice for other providers", async () => {
  await render({ limit: {} });
  expect(container.textContent).toContain("Usage limit reached");
  expect(button("Check balance")).toBeUndefined();
});
