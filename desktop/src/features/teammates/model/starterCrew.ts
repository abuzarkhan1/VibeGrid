import type { AgentModel } from "../../sessions/model/models";
import type { HarnessId } from "../../sessions/model/session";
import { TEAMMATE_TEMPLATES } from "./templates";
import type {
  CreateTeammateInput,
  TeammateAutonomy,
  TeammateProfile,
} from "./types";

type LocalServer = {
  id: string;
  reachable: boolean;
  models: readonly string[];
};

export function localChoices(
  models: readonly AgentModel[],
  servers: readonly LocalServer[],
) {
  return models.filter((model) =>
    servers.some((server) => {
      const provider = model.provider?.id
        .toLowerCase()
        .replace(/^custom:/, "")
        .replace(/[-_ ]/g, "");
      if (!server.reachable || provider !== server.id.replace(/-/g, ""))
        return false;
      const native = model.nativeId ?? model.id;
      return server.models.some(
        (name) =>
          native === name ||
          native === model.provider?.id + "/" + name ||
          native === model.provider?.id + ":" + name,
      );
    }),
  );
}

type StarterSelection = {
  names: readonly string[];
  project: string;
  autonomy: TeammateAutonomy;
  engine: { harness: HarnessId; model?: string };
};

export function starterInputs(
  selection: StarterSelection,
  existing: readonly string[],
): CreateTeammateInput[] {
  const taken = new Set([
    "lead",
    ...existing.map((name) => name.toLowerCase()),
  ]);
  return selection.names.flatMap((name): CreateTeammateInput[] => {
    const key = name.toLowerCase();
    if (taken.has(key)) return [];
    taken.add(key);
    const template = TEAMMATE_TEMPLATES.find(
      (item) => item.name.toLowerCase() === key,
    );
    const { harness, model } = selection.engine;
    return [
      {
        requestId: crypto.randomUUID(),
        name,
        role: template?.role ?? name + " specialist",
        mascot: template?.mascot ?? { shape: "clover", color: "#2fb36b" },
        instructions:
          template?.instructions ?? "You are the " + name + " teammate.",
        scope: {
          projects: selection.project ? [selection.project] : "all",
          paths: [],
        },
        chatHarness: harness,
        ...(model
          ? { chatModel: model, taskModel: model, taskHarness: harness }
          : {}),
        autonomy: selection.autonomy,
        pinned: true,
      },
    ];
  });
}

export type StarterResult = { input: CreateTeammateInput; error?: string };

export function launchStarters(
  inputs: readonly CreateTeammateInput[],
  create: (input: CreateTeammateInput) => Promise<TeammateProfile>,
): Promise<StarterResult[]> {
  return Promise.all(
    inputs.map(async (input) => {
      try {
        const profile = await create(input);
        if (!profile?.id) throw new Error("No teammate was returned.");
        return { input };
      } catch (error) {
        return {
          input,
          error:
            (error instanceof Error ? error.message : String(error)) ||
            "Creation failed",
        };
      }
    }),
  );
}
