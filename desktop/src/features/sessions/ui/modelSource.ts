import { createContext, useContext } from "react";
import {
  findModel,
  modelsFor,
  resolveModel,
  type AgentModel,
} from "../model/models";
import type { HarnessId } from "../model/session";
import {
  hasProbedHarnessAvailability,
  isHarnessAvailable,
  probeHarnessAvailability,
} from "../../../integrations/harness/core/availability";
import { isHarnessCatalogRefreshing } from "../../../integrations/harness/core/catalogRefreshState";
import { refreshHarnessCatalogs } from "../../../integrations/harness/core/registry";

export type ModelSource = {
  id?: string;
  modelsFor(harness: HarnessId): AgentModel[];
  resolve(harness: HarnessId, id?: string): AgentModel;
  find(id: string): AgentModel | undefined;
  available(harness: HarnessId): boolean;
  probed(): boolean;
  refreshing?(harness: HarnessId): boolean;
  refresh(harnesses: HarnessId[], options?: { force?: boolean }): void;
};

export const LOCAL_MODEL_SOURCE: ModelSource = {
  modelsFor,
  resolve: resolveModel,
  find: findModel,
  available: isHarnessAvailable,
  probed: hasProbedHarnessAvailability,
  refreshing: isHarnessCatalogRefreshing,
  refresh: (harnesses, options) => {
    void probeHarnessAvailability({ force: options?.force });
    void refreshHarnessCatalogs(harnesses, options);
  },
};

export const ModelSourceContext =
  createContext<ModelSource>(LOCAL_MODEL_SOURCE);

export const useModelSource = () => useContext(ModelSourceContext);
