// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  FEATURE_TOUR_STORAGE_KEY,
  TOUR_SPOTS,
  loadTourSeen,
  markTourSeen,
  resetTourSeen,
  shouldShowTour,
} from "./featureTour";

beforeEach(() => localStorage.clear());

describe("feature tour ledger", () => {
  it("shows until every spot is seen", () => {
    expect(TOUR_SPOTS.length).toBeGreaterThan(0);
    expect(shouldShowTour()).toBe(true);
    for (const spot of TOUR_SPOTS) markTourSeen(spot.id);
    expect(shouldShowTour()).toBe(false);
    expect([...loadTourSeen()].sort()).toEqual(TOUR_SPOTS.map((s) => s.id).sort());
  });

  it("persists each spot once under the versioned key", () => {
    markTourSeen(TOUR_SPOTS[0].id);
    markTourSeen(TOUR_SPOTS[0].id);
    expect(localStorage.getItem(FEATURE_TOUR_STORAGE_KEY)).toBe(
      JSON.stringify({ seen: [TOUR_SPOTS[0].id] }),
    );
    expect(loadTourSeen()).toEqual([TOUR_SPOTS[0].id]);
  });

  it("reopens after a reset and treats corrupt storage as unseen", () => {
    for (const spot of TOUR_SPOTS) markTourSeen(spot.id);
    resetTourSeen();
    expect(shouldShowTour()).toBe(true);
    localStorage.setItem(FEATURE_TOUR_STORAGE_KEY, "{not json");
    expect(loadTourSeen()).toEqual([]);
  });
});
