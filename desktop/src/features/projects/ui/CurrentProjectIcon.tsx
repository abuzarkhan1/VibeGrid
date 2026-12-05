import { useTabGroupLogos } from "../hooks/useTabGroupLogos";
import { useProjectAppearance } from "../hooks/useProjectAppearance";
import { basename } from "../../../platform/tauri/fs";
import { projectKey, projectName } from "../../../shared/lib/paths";
import {
  resolveTabGroupColor,
  resolveTabGroupLabel,
  resolveTabGroupLogo,
} from "../../workspace/model/tabGroups";
import { ProjectLogoIcon } from "./ProjectLogoIcon";
import { ProjectDot } from "./ProjectDot";

/** The project's name as the rail and pickers show it, renames included. */
export function useProjectLabel(cwd: string): string {
  const { groupLabels } = useProjectAppearance();
  return resolveTabGroupLabel(
    projectKey(cwd),
    groupLabels,
    basename(cwd) || projectName(cwd),
  );
}

/** The project's saved logo, or its color dot when it has none. */
export function CurrentProjectIcon({
  cwd,
  className = "size-5",
  dotClassName = "size-3.5",
}: {
  cwd: string;
  className?: string;
  dotClassName?: string;
}) {
  const { groupColors, groupCustomColors } = useProjectAppearance();
  const groupLogos = useTabGroupLogos();
  const key = projectKey(cwd);
  const seed = projectName(cwd);
  const logoPath = resolveTabGroupLogo(key, groupLogos);
  if (logoPath)
    return (
      <ProjectLogoIcon
        path={logoPath}
        className={`${className} shrink-0 rounded-[5px]`}
        imageClassName={className}
      />
    );
  return (
    <span
      className={`${className} grid shrink-0 place-items-center rounded-[5px] bg-content/8`}
    >
      <ProjectDot
        color={resolveTabGroupColor(key, groupColors, groupCustomColors, seed)}
        className={dotClassName}
      />
    </span>
  );
}