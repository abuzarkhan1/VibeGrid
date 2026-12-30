import { variables } from "../theme";
import { signature, signatureOverrides, SIGNATURE_ID } from "./definition";

export function followSignature(alwaysDark = false) {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: light)");
  let restore: (() => void) | undefined;
  function sync() {
    restore?.();
    restore = undefined;
    let mode;
    try {
      if (localStorage.getItem("vibegrid.activeTheme") !== SIGNATURE_ID) return;
      mode = localStorage.getItem("vibegrid.colorScheme");
    } catch {
      return;
    }
    if (!mode || mode === "glass") return;
    const light =
      !alwaysDark &&
      (mode === "light" || (mode === "system" && system.matches));
    const scheme = light ? "light" : "dark";
    const props = {
      ...variables(signature.variants[scheme]),
      ...signatureOverrides(scheme),
    };
    const prior = Object.keys(props).map(
      (key) => [key, root.style.getPropertyValue(key)] as const,
    );
    const wasLight = root.classList.contains("theme-light");
    const design = root.dataset.design;
    restore = () => {
      root.classList.toggle("theme-light", wasLight);
      if (design) root.dataset.design = design;
      else delete root.dataset.design;
      for (const [key, value] of prior) root.style.setProperty(key, value);
    };
    root.classList.toggle("theme-light", light);
    root.dataset.design = SIGNATURE_ID;
    for (const [key, value] of Object.entries(props))
      root.style.setProperty(key, value);
  }
  function storage(e: StorageEvent) {
    if (
      !e.key ||
      ["vibegrid.activeTheme", "vibegrid.colorScheme"].includes(e.key)
    )
      sync();
  }
  sync();
  system.addEventListener("change", sync);
  window.addEventListener("storage", storage);
  return () => {
    system.removeEventListener("change", sync);
    window.removeEventListener("storage", storage);
    restore?.();
  };
}
