import { captureReaderAnchor, readerAnchorTop } from "./readerAnchor";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  SessionPane,
  type SessionPaneProps,
} from "../../src/features/sessions/ui/SessionPane";
import {
  TranscriptPool,
  TranscriptPoolOutlet,
} from "../../src/features/sessions/ui/TranscriptPool";
import type { ContextUsage } from "../../src/features/sessions/model/contextUsage";
import type {
  Block,
  QueuedMessage,
} from "../../src/features/sessions/model/session";
import {
  saveTranscriptAnchor,
  saveTranscriptLayout,
} from "../../src/features/settings/model/appearance";
import "../../src/styles/index.css";

// Use the actual composer, review card and transcript. Only native IPC is fake.
Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: async (command: string) => {
      if (command === "plugin:event|listen") return 0;
      if (command === "plugin:event|unlisten") return;
      if (command === "control_load") return null;
      if (command === "session_checkpoint_status") return { files: [] };
      throw new Error(`Unexpected fixture command: ${command}`);
    },
  },
});
saveTranscriptAnchor(true);
saveTranscriptLayout("chat");
const noop = () => {};
const callbacks = {
  onFocus: noop,
  onClose: noop,
  onCwdChange: noop,
  onBranchChange: noop,
  onWorkspaceModeChange: noop,
  onWorktreeBaseChange: noop,
  onModelChange: noop,
  onModelSettingsChange: noop,
  onRuntimeModeChange: noop,
  onSubmit: noop,
  onSaveDraft: noop,
  onRemoveDraft: noop,
  onStop: noop,
  onCompactContext: () => false,
  onPlaceSessionInFolder: noop,
  onDeleteQueuedMessage: noop,
  onEditQueuedMessage: noop,
  onQueuedMessageEditingChange: noop,
  onSteerQueuedMessage: noop,
  onResumeQueue: noop,
  onUsageLimitResume: noop,
  onUsageLimitResumeAtReset: noop,
  onUsageLimitDismiss: noop,
  onApproval: noop,
  onQuestionReply: noop,
  onOpenFile: noop,
  onOpenDiff: noop,
  onOpenPlan: noop,
  onBuildPlan: noop,
  onNewTerminal: noop,
  onBtwSubmit: noop,
  onBtwRetry: noop,
} satisfies Partial<SessionPaneProps>;

function Fixture() {
  const [pool] = useState(() => new TranscriptPool());
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [context, setContext] = useState<ContextUsage>();
  const [busy, setBusy] = useState(true);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
  const projectless = new URLSearchParams(location.search).has("projectless");
  const [cwd, setCwd] = useState(
    projectless ? "/app-data/chats/replay" : "/repo",
  );
  useEffect(() => {
    Object.assign(window, {
      captureReaderAnchor,
      readerAnchorTop,
      setReplayContext: setContext,
      setReplayBlocks: (
        blocks: Block[],
        busy: boolean,
        queuedMessages: QueuedMessage[] = [],
      ) => {
        setBlocks(blocks);
        setBusy(busy);
        setQueuedMessages(queuedMessages);
      },
    });
  }, []);
  return (
    <>
      <SessionPane
        {...callbacks}
        onCwdChange={(_id, path) => setCwd(path)}
        onMoveQueuedMessage={(_id, messageId, direction) => setQueuedMessages((previous) => {
          const next = [...previous];
          const index = next.findIndex((message) => message.id === messageId);
          const target = index + direction;
          if (index < 0 || target < 0 || target >= next.length) return previous;
          [next[index], next[target]] = [next[target], next[index]];
          return next;
        })}
        onSubmit={(_id, text, _attachments, options) => {
          Object.assign(window, { lastReplaySubmit: { text, options } });
          return true;
        }}
        session={{
          id: "replay",
          title: "Replay",
          cwd,
          harness: "claude",
          model: "claude:opus",
          modelSettings: {},
          runtimeMode: "supervised",
          blocks,
          context,
          busy,
          queuedMessages,
        }}
        visible
        focused
        composerFocused
        inSplit={false}
        recents={projectless ? [{ path: "/repo", openedAt: 1 }] : []}
        transcriptPool={pool}
      />
      <TranscriptPoolOutlet pool={pool} />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
