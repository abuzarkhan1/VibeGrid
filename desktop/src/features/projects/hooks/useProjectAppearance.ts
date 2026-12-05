import { useEffect, useState } from "react";
import { subscribeProjectPathsChanged } from "../model/recents";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLabels,
} from "../../workspace/model/tabGroups";

function loadAppearance() {
  return {
    groupLabels: loadTabGroupLabels(),
    groupColors: loadTabGroupColors(),
    groupCustomColors: loadTabGroupCustomColors(),
  };
}

/** Projects' names and colors as picked in the project menu. */
export function useProjectAppearance() {
  const [appearance, setAppearance] = useState(loadAppearance);
  useEffect(
    () => subscribeProjectPathsChanged(() => setAppearance(loadAppearance())),
    [],
  );
  return appearance;
}