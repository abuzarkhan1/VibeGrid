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

export function useProjectAppearance() {
  const [appearance, setAppearance] = useState(loadAppearance);
  useEffect(
    () => subscribeProjectPathsChanged(() => setAppearance(loadAppearance())),
    [],
  );
  return appearance;
}