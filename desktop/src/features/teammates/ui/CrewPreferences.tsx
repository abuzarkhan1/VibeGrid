import { useState } from "react";
import {
  crewMotion,
  focusMode,
  setCrewPreference,
} from "../model/crewPreferences";
export function CrewPreferences() {
  const [focus, setFocus] = useState(focusMode);
  const [motion, setMotion] = useState(crewMotion);
  return (
    <div className="crew-tools text-xs text-content-muted">
      <button
        className="tm-btn tm-btn--sm"
        aria-pressed={focus}
        title="Only notify me about required input and errors"
        onClick={() => {
          setCrewPreference("focus", focus ? "0" : "1");
          setFocus(!focus);
        }}
      >
        Focus mode {focus ? "on" : "off"}
      </button>
      <label>
        {" "}
        Mascots{" "}
        <select
          aria-label="Mascot motion"
          value={motion}
          onChange={(e) => {
            setCrewPreference("motion", e.target.value);
            setMotion(crewMotion());
          }}
        >
          <option>Full</option>
          <option>Calm</option>
          <option>Still</option>
        </select>
      </label>
    </div>
  );
}
