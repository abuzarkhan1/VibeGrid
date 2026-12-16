// FILE: pages/chat.tsx
// Purpose: One Settings page, split out of SettingsView so the shell owns the
//          navigation, the header and search, and each page owns its own rows.
// Layer: Settings UI
// Exports: ChatPage

import { useEffect, useState } from "react";
import { Segmented } from "../../../../shared/ui/Segmented";
import {
  loadTranscriptLayout,
  loadTranscriptAnchor,
  saveTranscriptLayout,
  saveTranscriptAnchor,
  TRANSCRIPT_ANCHOR_CHANGE_EVENT,
  type TranscriptLayout,
} from "../../model/appearance";
import {
  saveComposerAutocorrect,
  saveComposerPredictions,
  savePacedReveal,
  savePromptEnhanceEnabled,
  usePacedReveal,
  useComposerAutocorrect,
  useComposerPredictions,
  usePromptEnhanceEnabled,
} from "../../model/displayPrefs";
import {
  loadAutoCompactEnabled,
  loadColdResumeEnabled,
  saveAutoCompactEnabled,
  loadDiffViewer,
  loadFormatOnSave,
  loadModelControls,
  saveColdResumeEnabled,
  saveDiffViewer,
  saveFormatOnSave,
  saveModelControls,
  type DiffViewer,
  type ModelControls,
} from "../../model/settings";
import { Group, Row, Toggle } from "../settingsPrimitives";

export function ChatPage() {
  const pacedReveal = usePacedReveal();
  const [transcriptLayout, setTranscriptLayout] =
    useState<TranscriptLayout>(loadTranscriptLayout);
  const [transcriptAnchor, setTranscriptAnchor] =
    useState(loadTranscriptAnchor);
  const [modelControls, setModelControls] =
    useState<ModelControls>(loadModelControls);
  const [diffViewer, setDiffViewer] = useState<DiffViewer>(loadDiffViewer);
  const [formatOnSave, setFormatOnSave] = useState(loadFormatOnSave);
  const [coldResumeEnabled, setColdResumeEnabled] = useState(
    loadColdResumeEnabled,
  );
  const [autoCompactEnabled, setAutoCompactEnabled] = useState(
    loadAutoCompactEnabled,
  );
  const composerAutocorrect = useComposerAutocorrect();
  const composerPredictions = useComposerPredictions();
  const promptEnhanceEnabled = usePromptEnhanceEnabled();

  useEffect(() => {
    const onAnchor = (event: Event) => {
      setTranscriptAnchor((event as CustomEvent<boolean>).detail === true);
    };
    window.addEventListener(TRANSCRIPT_ANCHOR_CHANGE_EVENT, onAnchor);
    return () => {
      window.removeEventListener(TRANSCRIPT_ANCHOR_CHANGE_EVENT, onAnchor);
    };
  }, []);

  const onTranscriptLayout = (next: TranscriptLayout) => {
    saveTranscriptLayout(next);
    setTranscriptLayout(next);
  };

  const onTranscriptAnchor = (next: boolean) => {
    saveTranscriptAnchor(next);
    setTranscriptAnchor(next);
  };

  const onModelControls = (next: ModelControls) => {
    saveModelControls(next);
    setModelControls(next);
  };

  const onDiffViewer = (next: DiffViewer) => {
    saveDiffViewer(next);
    setDiffViewer(next);
  };

  const onFormatOnSave = (next: boolean) => {
    saveFormatOnSave(next);
    setFormatOnSave(next);
  };

  const onColdResumeEnabled = (next: boolean) => {
    saveColdResumeEnabled(next);
    setColdResumeEnabled(next);
  };

  const onAutoCompactEnabled = (next: boolean) => {
    saveAutoCompactEnabled(next);
    setAutoCompactEnabled(next);
  };

  return (
    <>
      <Group title="Transcript">
        <Row id="transcript-layout" label="Transcript layout">
          <Segmented
            label="Transcript layout"
            value={transcriptLayout}
            options={[
              { value: "full", label: "Full width" },
              { value: "chat", label: "Chat" },
            ]}
            onChange={onTranscriptLayout}
          />
        </Row>
        <Row id="anchor-prompts" label="Anchor prompts to top">
          <Toggle
            label="Anchor prompts to top"
            on={transcriptAnchor}
            onChange={onTranscriptAnchor}
          />
        </Row>
        <Row id="paced-reveal" label="Smooth text reveal">
          <Toggle
            label="Smooth text reveal"
            on={pacedReveal}
            onChange={savePacedReveal}
          />
        </Row>
      </Group>

      <Group title="Composer">
        <Row id="model-controls" label="Model controls">
          <Segmented
            label="Model controls"
            value={modelControls}
            options={[
              { value: "menu", label: "Menu" },
              { value: "beside", label: "Beside" },
            ]}
            onChange={onModelControls}
          />
        </Row>
        <Row id="composer-autocorrect" label="Autocorrect">
          <Toggle
            label="Autocorrect"
            on={composerAutocorrect}
            onChange={saveComposerAutocorrect}
          />
        </Row>
        <Row
          id="composer-predictions"
          label="Suggested replies"
          description="Press Tab or Right Arrow to insert a suggestion as a draft. Uses the chat’s provider and account when it supports text prompts, otherwise another available provider."
        >
          <Toggle
            label="Suggested replies"
            on={composerPredictions}
            onChange={saveComposerPredictions}
          />
        </Row>
        <Row
          id="prompt-enhance"
          label="Enhance prompt"
          description="Adds a sparkle button to the composer that rewrites your draft into a clear, to-the-point prompt before you send it. Uses the chat’s provider and account."
        >
          <Toggle
            label="Enhance prompt"
            on={promptEnhanceEnabled}
            onChange={savePromptEnhanceEnabled}
          />
        </Row>
        <Row
          id="auto-compact"
          label="Auto-compact full conversations"
          description="Compact idle chats once the context window is 85% full. Works with every provider; summarises on an available chat provider and opens a fresh thread. Off by default."
        >
          <Toggle
            label="Auto-compact full conversations"
            on={autoCompactEnabled}
            onChange={onAutoCompactEnabled}
          />
        </Row>
        <Row
          id="cold-resume"
          label="Ask before cold resume"
          description="Choose whether to compact Claude chats after an hour idle and over 100K tokens."
        >
          <Toggle
            label="Ask before cold resume"
            on={coldResumeEnabled}
            onChange={onColdResumeEnabled}
          />
        </Row>
      </Group>

      <Group title="Editor">
        <Row
          id="format-on-save"
          label="Format on save"
          description="Use Prettier on supported files."
        >
          <Toggle
            label="Format on save"
            on={formatOnSave}
            onChange={onFormatOnSave}
          />
        </Row>
      </Group>

      <Group title="Code review">
        <Row
          id="diff-view"
          label="Diff view"
          description="Open changes in the file editor or a combined review."
        >
          <Segmented
            label="Diff view"
            value={diffViewer}
            options={[
              { value: "editor", label: "Editor" },
              { value: "unified", label: "Unified" },
            ]}
            onChange={onDiffViewer}
          />
        </Row>
      </Group>
    </>
  );
}
