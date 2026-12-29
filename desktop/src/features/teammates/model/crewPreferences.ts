export type CrewMotion = "Full" | "Calm" | "Still";
export function crewMotion(): CrewMotion {
  try {
    const level = localStorage.getItem("vibegrid:crew-motion");
    return level === "Still" || level === "Calm" ? level : "Full";
  } catch {
    return "Full";
  }
}
export function focusMode() {
  try {
    return localStorage.getItem("vibegrid:crew-focus") === "1";
  } catch {
    return false;
  }
}
export function setCrewPreference(key: "motion" | "focus", value: string) {
  localStorage.setItem("vibegrid:crew-" + key, value);
  window.dispatchEvent(new Event("vibegrid:crew-preferences"));
}
