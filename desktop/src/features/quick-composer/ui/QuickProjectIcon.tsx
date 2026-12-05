import { useEffect, useState } from "react";
import { projectKey, projectName } from "../../../shared/lib/paths";
import { projectLogoSrc } from "../../projects/model/projectLogos";
import { ProjectDot } from "../../projects/ui/ProjectDot";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLogos,
  resolveTabGroupColor,
  resolveTabGroupLogo,
} from "../../workspace/model/tabGroups";

export function loadQuickProjectAppearance() {
  return {
    logos: loadTabGroupLogos(),
    colors: loadTabGroupColors(),
    customColors: loadTabGroupCustomColors(),
  };
}

/** Project paths identify appearance settings; only saved logo files are images. */
export function QuickProjectIcon({
  projectPath,
  appearance,
  className,
}: {
  projectPath: string;
  appearance: ReturnType<typeof loadQuickProjectAppearance>;
  className?: string;
}) {
  const key = projectKey(projectPath);
  const seed = projectName(projectPath);
  const logoPath = resolveTabGroupLogo(key, appearance.logos);
  const src = projectLogoSrc(logoPath);
  const [failed, setFailed] = useState(false);
  // Reopening reloads appearance and retries a logo that may have been replaced.
  useEffect(() => setFailed(false), [src, appearance]);

  if (src && !failed)
    return (
      <img
        src={src}
        alt=""
        className={`rounded-[3px] object-cover ring-1 ring-content/15 ${className ?? ""}`}
        onError={() => setFailed(true)}
      />
    );
  return (
    <ProjectDot
      color={resolveTabGroupColor(
        key,
        appearance.colors,
        appearance.customColors,
        seed,
      )}
      className={className}
    />
  );
}