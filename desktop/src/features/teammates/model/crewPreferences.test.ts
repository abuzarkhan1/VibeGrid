// @vitest-environment happy-dom
import { it, expect, vi } from "vitest";
import { registerMascotTracking } from "../kit/mascotTracking";
import { setCrewPreference, crewMotion, focusMode } from "./crewPreferences";
it("keeps focus mode independent from mascot motion", () => {
  setCrewPreference("motion", "Calm");
  setCrewPreference("focus", "1");
  expect(focusMode()).toBe(true);
  expect(crewMotion()).toBe("Calm");
  setCrewPreference("motion", "Still");
  setCrewPreference("focus", "0");
  expect(focusMode()).toBe(false);
  expect(crewMotion()).toBe("Still");
});

it("stops scheduling gaze frames when no mascot is active", () => {
  const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  const mascot = document.createElement("span");
  mascot.dataset.mood = "idle";
  setCrewPreference("motion", "Still");
  const unregister = registerMascotTracking(mascot);
  try {
    window.dispatchEvent(new Event("pointermove"));
    expect(frame).not.toHaveBeenCalled();
    setCrewPreference("motion", "Full");
    window.dispatchEvent(new Event("pointermove"));
    expect(frame).toHaveBeenCalledTimes(1);
    setCrewPreference("motion", "Calm");
    expect(mascot.dataset.trackActive).toBe("false");
    window.dispatchEvent(new Event("pointermove"));
    expect(frame).toHaveBeenCalledTimes(1);
  } finally {
    unregister();
    frame.mockRestore();
    localStorage.clear();
  }
});
