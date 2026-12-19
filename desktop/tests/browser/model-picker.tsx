import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ModelPicker } from "../../src/features/sessions/ui/ModelPicker";
import {
  setHarnessModels,
  type AgentModel,
} from "../../src/features/sessions/model/models";
import type { ComposerMode } from "../../src/features/sessions/ui/modeCommands";
import "../../src/styles/index.css";

const MODEL: AgentModel = {
  id: "codex:gpt-5.6-sol",
  harness: "codex",
  name: "GLM 5",
  nativeId: "gpt-5.6-sol",
  settings: [
    {
      id: "serviceTier",
      label: "Service Tier",
      kind: "select",
      value: "default",
      options: [
        { value: "default", label: "Standard" },
        { value: "fast", label: "Fast", description: "Faster, more usage" },
        { value: "ultrafast", label: "Ultrafast", description: "Fastest" },
      ],
    },
  ],
};

setHarnessModels("codex", [MODEL]);

function Fixture() {
  const [mode, setMode] = useState<ComposerMode>("standard");
  return (
    <div className="flex h-[520px] flex-col justify-end">
      <div className="w-fit rounded-2xl border border-stroke bg-surface p-3">
        <ModelPicker
          harness="codex"
          model={MODEL.id}
          values={{ serviceTier: "default" }}
          modes={{
            choices: ["standard", "plan", "operator", "orchestrator"],
            value: mode,
            onChange: setMode,
          }}
          onChange={() => {}}
          onSettingsChange={() => {}}
        />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
