import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Modal } from "../../src/shared/ui/Modal";
import { Popover } from "../../src/shared/ui/Popover";
import { SecondaryButton } from "../../src/shared/ui/SecondaryButton";
import { ModelPicker } from "../../src/features/sessions/ui/ModelPicker";
import { setHarnessModels } from "../../src/features/sessions/model/models";
import { applyBaseFontSize } from "../../src/features/settings/model/typography";
import "../../src/styles/index.css";

declare global {
  interface Window {
    setBaseFontSize(px: number): void;
  }
}

window.setBaseFontSize = applyBaseFontSize;
const autofocusFixture = new URLSearchParams(window.location.search).has(
  "autofocus",
);
const menuFixture = new URLSearchParams(window.location.search).has("menu");
const modelMenuFixture = new URLSearchParams(window.location.search).has(
  "model-menu",
);

const MODEL_MENU_MODEL = {
  id: "cursor:fixture-model",
  harness: "cursor" as const,
  name: "Fixture Model",
  nativeId: "fixture-model",
  settings: [
    {
      id: "context",
      label: "Context",
      kind: "select" as const,
      value: "200k",
      options: [
        { value: "200k", label: "200K" },
        { value: "1m", label: "1M" },
        { value: "2m", label: "2M" },
      ],
    },
  ],
};

if (modelMenuFixture) setHarnessModels("cursor", [MODEL_MENU_MODEL]);

function MenuFixture() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex flex-col items-start gap-2 p-6">
      <SecondaryButton>Before menu</SecondaryButton>
      <SecondaryButton
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        Open ordinary menu
      </SecondaryButton>
      <SecondaryButton>After menu</SecondaryButton>
      {open ? (
        <Popover
          anchor={trigger}
          autoFocus
          onDismiss={() => setOpen(false)}
          role="menu"
          aria-label="Ordinary menu"
        >
          <button
            type="button"
            role="menuitem"
            className="block rounded-md px-3 py-2 text-left hover:bg-content/10"
          >
            First item
          </button>
          <button
            type="button"
            role="menuitem"
            className="block rounded-md px-3 py-2 text-left hover:bg-content/10"
          >
            Second item
          </button>
        </Popover>
      ) : null}
    </div>
  );
}

function ModelMenuFixture() {
  const [model, setModel] = useState(MODEL_MENU_MODEL.id);
  const [values, setValues] = useState({ context: "200k" });
  return (
    <div className="flex flex-col items-start gap-2 p-6">
      <SecondaryButton>Before model picker</SecondaryButton>
      <ModelPicker
        harness="cursor"
        model={model}
        values={values}
        onChange={(_harness, id) => setModel(id)}
        onSettingsChange={setValues}
      />
      <output aria-label="Selected model">{model}</output>
      <SecondaryButton>After model picker</SecondaryButton>
    </div>
  );
}

function Fixture() {
  const [px, setPx] = useState(13);
  const [nestedOpen, setNestedOpen] = useState(false);
  const [autofocusOpen, setAutofocusOpen] = useState(false);
  const nestedTrigger = useRef<HTMLButtonElement>(null);
  if (autofocusFixture) {
    return (
      <div className="p-6">
        <SecondaryButton onClick={() => setAutofocusOpen(true)}>
          Open autofocus dialog
        </SecondaryButton>
        {autofocusOpen ? (
          <Modal
            title="Autofocus dialog"
            onClose={() => setAutofocusOpen(false)}
          >
            <div className="p-4">
              <input
                autoFocus
                aria-label="Autofocused dialog input"
                className="h-8 w-full rounded-md border border-stroke bg-background-base px-2 text-[13px]"
              />
            </div>
          </Modal>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-6 p-6 text-content">
      <div className="flex items-center gap-2">
        <SecondaryButton>Secondary</SecondaryButton>
        <SecondaryButton danger>Danger</SecondaryButton>
      </div>
      <div className="h-40" />
      <div className="relative h-40">
        <Popover anchor={{ x: 40, y: 320 }} width={280}>
          <div className="p-3 text-ui-sm">Popover body</div>
        </Popover>
      </div>
      <label className="flex items-center gap-2 text-ui-sm">
        Base size
        <input
          type="range"
          min={11}
          max={18}
          value={px}
          aria-label="Fixture base size"
          onChange={(event) => {
            const next = Number(event.target.value);
            setPx(next);
            window.setBaseFontSize(next);
          }}
        />
      </label>
      <Modal
        onClose={() => {}}
        title="Dialog title"
        description="Dialog description"
        size="md"
      >
        <div className="flex flex-wrap items-center gap-2 p-4 text-ui-sm">
          <SecondaryButton>First action</SecondaryButton>
          <SecondaryButton>Second action</SecondaryButton>
          <SecondaryButton
            onClick={() => setNestedOpen(true)}
            ref={nestedTrigger}
            aria-haspopup="dialog"
            aria-expanded={nestedOpen}
          >
            Open nested dialog
          </SecondaryButton>
          <details className="px-4">
            <summary className="cursor-pointer py-2 text-ui-sm text-content-muted">
              Process details
            </summary>
            <div className="pb-3">
              <SecondaryButton>Hidden process action</SecondaryButton>
            </div>
          </details>
          {nestedOpen ? (
            <Popover
              anchor={nestedTrigger}
              autoFocus
              onDismiss={() => setNestedOpen(false)}
              role="dialog"
              aria-label="Nested dialog"
            >
              <div className="flex min-w-40 flex-col gap-1 p-1">
                <SecondaryButton>Nested first</SecondaryButton>
                <SecondaryButton>Nested second</SecondaryButton>
              </div>
            </Popover>
          ) : null}
        </div>
        <div className="p-4 text-ui-sm">Dialog body</div>
      </Modal>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {modelMenuFixture ? (
      <ModelMenuFixture />
    ) : menuFixture ? (
      <MenuFixture />
    ) : (
      <Fixture />
    )}
  </StrictMode>,
);
