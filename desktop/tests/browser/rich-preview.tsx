import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentTranscript } from "../../src/features/sessions/ui/AgentTranscript";
import RichFilePanel from "../../src/features/files/ui/RichFilePanel";
import {
  previewTarget,
  type PreviewTarget,
} from "../../src/features/files/model/richPreview";
import { setRemoteCommandRunner } from "../../src/platform/tauri/fs";
import "../../src/styles/index.css";

const files: Record<string, string> = {
  "report.csv": "Region,Revenue\nNorth,120\nSouth,30\nWest,44",
  "page.html":
    '<p>Static report</p><script>document.body.append("Script ran")</script>',
  "details.json": '{"meta":{"key":"nested value"}}',
  "analysis.ipynb": JSON.stringify({
    cells: [
      { cell_type: "markdown", source: "# Summary" },
      {
        cell_type: "code",
        source: ["print(42)"],
        outputs: [
          { text: ["42"] },
          {
            data: {
              "text/html":
                "<b>saved output</b><script>document.body.append('unsafe')</script>",
            },
          },
        ],
      },
    ],
  }),
  "sales.vl.json": JSON.stringify({
    data: {
      values: [
        { region: "North", amount: 25 },
        { region: "South", amount: 36 },
      ],
    },
    mark: "bar",
    encoding: {
      x: { field: "region", type: "nominal" },
      y: { field: "amount", type: "quantitative" },
    },
  }),
};
let version = 1;
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args: Record<string, string>) => {
      if (command === "stat_files") return [];
      if (command === "mobile_read_text_file") return files[args.relative];
      if (command === "prepare_file_preview")
        return URL.createObjectURL(
          new Blob([args.html], { type: "text/html" }),
        );
      throw Error(command);
    },
    convertFileSrc: (id: string) => id,
  },
});
setRemoteCommandRunner(async (command, args) => {
  if (command === "stat_files")
    return [{ path: "remote://test/repo/report.csv", mtimeMs: version }];
  if (
    command === "read_binary_file" &&
    args.path === "remote://test/repo/report.csv"
  )
    return btoa(files["report.csv"]);
  throw Error(command);
});
function Fixture() {
  const [target, setTarget] = useState<PreviewTarget>();
  const open = (name: string) =>
    setTarget(
      previewTarget(
        name === "report.csv" ? "remote://test/repo" : "/repo",
        name,
      ),
    );
  return (
    <div className="@container relative flex h-full">
      <main className="flex min-w-0 flex-1 flex-col">
        <button
          onClick={() => {
            files["report.csv"] += "\nEast,99";
            version++;
          }}
        >
          Change remote file
        </button>
        <AgentTranscript
          cwd="/repo"
          visible
          blocks={[
            { id: "task", role: "user", text: "Prepare a report" },
            {
              id: "edit",
              role: "tool",
              text: "Write",
              tool: {
                kind: "write",
                paths: Object.keys(files),
                status: "completed",
              },
            },
            { id: "reply", role: "assistant", text: "Ready" },
          ]}
          onPreviewFile={open}
        />
      </main>
      {target && (
        <RichFilePanel
          target={target}
          onPreviewFile={open}
          onClose={() => setTarget(undefined)}
          onOpenFile={(p) => (document.title = p)}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
