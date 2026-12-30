// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AMBIENT_IDLE_MS,
  ambientMotionActive,
  subscribeAmbientMotion,
} from "./ambientMotion";

let hidden = false;
let unsubscribe = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});

afterEach(() => {
  unsubscribe();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("pauses after the idle window and resumes on input", () => {
  const listener = vi.fn();
  unsubscribe = subscribeAmbientMotion(listener);
  expect(ambientMotionActive()).toBe(true);

  vi.advanceTimersByTime(AMBIENT_IDLE_MS - 1_000);
  window.dispatchEvent(new Event("keydown"));
  vi.advanceTimersByTime(AMBIENT_IDLE_MS - 1_000);
  expect(ambientMotionActive()).toBe(true);

  vi.advanceTimersByTime(1_000);
  expect(ambientMotionActive()).toBe(false);
  expect(document.documentElement.hasAttribute("data-ambient-paused")).toBe(true);
  expect(vi.getTimerCount()).toBe(0);

  window.dispatchEvent(new Event("pointermove"));
  expect(ambientMotionActive()).toBe(true);
  expect(document.documentElement.hasAttribute("data-ambient-paused")).toBe(false);
  expect(listener).toHaveBeenCalledTimes(2);
});

it("pauses while blurred or hidden, even with input", () => {
  unsubscribe = subscribeAmbientMotion(() => {});
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("pointermove"));
  expect(ambientMotionActive()).toBe(false);

  window.dispatchEvent(new Event("focus"));
  expect(ambientMotionActive()).toBe(true);

  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(ambientMotionActive()).toBe(false);
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(ambientMotionActive()).toBe(true);
});

it("removes its timers and root state with the last subscriber", () => {
  unsubscribe = subscribeAmbientMotion(() => {});
  window.dispatchEvent(new Event("blur"));
  unsubscribe();
  expect(vi.getTimerCount()).toBe(0);
  expect(document.documentElement.hasAttribute("data-ambient-paused")).toBe(false);
});
