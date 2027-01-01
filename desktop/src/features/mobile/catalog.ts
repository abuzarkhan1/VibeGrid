import { isHarnessAvailable } from "../../integrations/harness/core/availability";
import {
  canCompactHarnessContext,
  canSteerHarness,
} from "../../integrations/harness/core/registry";
import { harnessSupportsEditLastTurn } from "../sessions/model/editLastTurn";
import { harnessSupportsFork } from "../sessions/model/fork";
import {
  isPickerProviderVisible,
  modelEffortSetting,
  modelsFor,
} from "../sessions/model/models";
import {
  HARNESSES,
  HARNESS_TITLE,
  type HarnessId,
} from "../sessions/model/session";

const EVERY = [
  "create",
  "send",
  "stop",
  "decide",
  "answer",
  "queueEdit",
  "queueMove",
  "queueCancel",
  "queueResume",
  "rename",
  "pin",
  "archive",
  "restoreSession",
  "deleteSession",
  "updateGoal",
  "createCheckpoint",
  "restoreCheckpoint",
];

export function providerOperations(harness: HarnessId): string[] {
  return [
    ...EVERY,
    ...(canSteerHarness(harness) ? ["steer"] : []),
    ...(harnessSupportsFork(harness) ? ["fork"] : []),
    ...(harnessSupportsEditLastTurn(harness) ? ["regenerate"] : []),
    ...(canCompactHarnessContext(harness) ? ["compact"] : []),
  ];
}

export function mobileProviders() {
  return HARNESSES.filter(isPickerProviderVisible).map((harness) => {
    const models = modelsFor(harness);
    const installed = isHarnessAvailable(harness);
    const ready = installed && models.length > 0;
    return {
      id: harness,
      label: HARNESS_TITLE[harness],
      ready,
      ...(ready
        ? {}
        : {
            reason: installed
              ? "Sign in to this provider on the desktop."
              : "Install this provider on the desktop.",
          }),
      operations: ready ? providerOperations(harness) : [],
      models: models.slice(0, 200).map((model) => ({
        id: model.id,
        name: model.name.slice(0, 200),
        efforts: (modelEffortSetting(model)?.options ?? [])
          .map((option) => option.value)
          .slice(0, 20),
      })),
    };
  });
}
