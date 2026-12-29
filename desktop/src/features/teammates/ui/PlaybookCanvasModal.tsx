import { usePlaybookRuns } from "../model/playbookRuntime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Plus, RotateCcw, Sparkles, Trash2 } from "../../../shared/ui/icons";
import {
  convertGraphToPlaybook,
  convertPlaybookToGraph,
  loadSavedPlaybookGraph,
  savePlaybookGraph,
  validatePlaybookGraph,
  type PlaybookGraph,
  type PlaybookGraphNode,
  type PlaybookNodeKind,
} from "../model/playbookGraph";
import type { PlaybookDefinition } from "../model/playbooks";

const NODE_WIDTH = 196;
const NODE_HEIGHT = 76;

const NODE_PALETTE: ReadonlyArray<{
  readonly kind: PlaybookNodeKind;
  readonly label: string;
  readonly accent: string;
}> = [
  { kind: "agent", label: "Teammate", accent: "var(--tm-accent-text)" },
  { kind: "prompt", label: "Prompt", accent: "#3b82f6" },
  { kind: "condition", label: "Condition", accent: "#f59e0b" },
  { kind: "approval", label: "Approval Gate", accent: "#ef4444" },
  { kind: "output", label: "Output", accent: "#10b981" },
];

export function PlaybookCanvasModal({
  playbook,
  onSavePlaybook,
  onClose,
}: {
  readonly playbook: PlaybookDefinition;
  readonly onSavePlaybook: (
    updated: PlaybookDefinition,
    graph: PlaybookGraph,
  ) => void;
  readonly onClose: () => void;
}) {
  const initialGraph = useMemo(
    () =>
      loadSavedPlaybookGraph(playbook.id) ?? convertPlaybookToGraph(playbook),
    [playbook],
  );
  const [history, setHistory] = useState<PlaybookGraph[]>([initialGraph]);
  const [cursor, setCursor] = useState(0);
  const graph = history[cursor] ?? initialGraph;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialGraph.nodes[1]?.id ?? initialGraph.nodes[0]?.id ?? null,
  );
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [connectBranch, setConnectBranch] = useState<"true" | "false">("true");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 16, y: 16 });
  const viewport = useRef<HTMLDivElement>(null);
  const moving = useRef<{ x: number; y: number } | null>(null);
  const run = [...usePlaybookRuns()]
    .reverse()
    .find((r) => r.playbookId === playbook.id);
  const dragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved?: boolean;
  } | null>(null);

  const commitGraph = useCallback(
    (updater: (cur: PlaybookGraph) => PlaybookGraph) => {
      setHistory((prev) => {
        const base = prev[cursor] ?? prev[prev.length - 1]!;
        const next = updater(base);
        const sliced = prev.slice(0, cursor + 1);
        return [...sliced, next].slice(-30);
      });
      setCursor((c) => Math.min(c + 1, 29));
    },
    [cursor],
  );

  const undo = useCallback(() => setCursor((c) => Math.max(0, c - 1)), []);
  const redo = useCallback(
    () => setCursor((c) => Math.min(history.length - 1, c + 1)),
    [history.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const validation = useMemo(() => validatePlaybookGraph(graph), [graph]);
  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const addNode = (kind: PlaybookNodeKind) => {
    const id = `${kind}-${Date.now().toString(36)}`;
    const maxX = graph.nodes.reduce((m, n) => Math.max(m, n.x), 80);
    const nextNode: PlaybookGraphNode = {
      id,
      kind,
      label:
        kind === "condition"
          ? "Check output"
          : kind === "approval"
            ? "Human sign-off"
            : kind === "output"
              ? "Post recap"
              : kind === "prompt"
                ? "Prepare context"
                : "Specialist step",
      x: Math.min(maxX + 60, 900),
      y: 120 + (graph.nodes.length % 4) * 90,
      ...(kind === "agent"
        ? { roleOrTeammate: "Lead", promptTemplate: "Work on: {{goal}}" }
        : {}),
      ...(kind === "condition" ? { conditionPattern: 'contains("PASS")' } : {}),
      ...(kind === "output" ? { outputTarget: "#crew" } : {}),
    };
    commitGraph((cur) => ({
      ...cur,
      nodes: [...cur.nodes, nextNode],
      edges: selectedNodeId
        ? [
            ...cur.edges,
            {
              id: `e-${selectedNodeId}-${id}`,
              from: selectedNodeId,
              to: id,
              ...(selectedNode?.kind === "condition"
                ? { branch: connectBranch }
                : {}),
            },
          ]
        : cur.edges,
    }));
    setSelectedNodeId(id);
  };

  const updateSelectedNode = (patch: Partial<PlaybookGraphNode>) => {
    if (!selectedNodeId) return;
    commitGraph((cur) => ({
      ...cur,
      nodes: cur.nodes.map((n) =>
        n.id === selectedNodeId ? { ...n, ...patch } : n,
      ),
    }));
  };

  const deleteSelectedNode = (id = selectedNodeId) => {
    if (!id) return;
    commitGraph((cur) => ({
      ...cur,
      nodes: cur.nodes.filter((n) => n.id !== id),
      edges: cur.edges.filter((e) => e.from !== id && e.to !== id),
    }));
    setSelectedNodeId(null);
  };

  const handleSave = () => {
    if (!validation.valid) return;
    const converted = convertGraphToPlaybook(graph);
    const saved = { ...graph, id: converted.id };
    savePlaybookGraph(saved);
    onSavePlaybook(converted, saved);
    onClose();
  };

  const nodeMap = useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n])),
    [graph.nodes],
  );

  return (
    <Modal
      onClose={onClose}
      title={`Visual Workflow · ${graph.name}`}
      description="Design branching multi-agent workflows with condition checks and approval gates."
      size="lg"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm flex flex-col gap-3 px-4 pb-4" data-playbook-canvas>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {NODE_PALETTE.map((item) => (
              <button
                key={item.kind}
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
                onClick={() => addNode(item.kind)}
              >
                <Plus className="size-3" />
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              disabled={cursor === 0}
              onClick={undo}
              title="Undo (⌘Z)"
            >
              <RotateCcw className="size-3" />
              Undo
            </button>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              disabled={cursor >= history.length - 1}
              onClick={redo}
              title="Redo (⌘⇧Z)"
            >
              Redo
            </button>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={() =>
                setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))
              }
            >
              −
            </button>
            <span className="min-w-10 text-center text-[11px] tabular-nums text-content-muted">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={() =>
                setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))
              }
            >
              +
            </button>
          </div>
        </div>

        {!validation.valid ? (
          <div className="tm-banner text-[12px]" role="alert">
            {validation.error}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_260px]">
          <div
            className="relative h-[380px] overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/[0.025]"
            ref={viewport}
            style={{ touchAction: "none" }}
            onPointerDown={(e) => {
              if (
                e.button !== 0 ||
                dragRef.current ||
                (e.target as Element).closest("button")
              )
                return;
              moving.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onLostPointerCapture={() => {
              moving.current = null;
              dragRef.current = null;
            }}
            onPointerMove={(e) => {
              if (moving.current) {
                setPan({
                  x: e.clientX - moving.current.x,
                  y: e.clientY - moving.current.y,
                });
                return;
              }
              const d = dragRef.current;
              if (!d) return;
              const dx = (e.clientX - d.startX) / zoom;
              const dy = (e.clientY - d.startY) / zoom;
              const move = (g: PlaybookGraph) => ({
                ...g,
                nodes: g.nodes.map((n) =>
                  n.id === d.nodeId
                    ? {
                        ...n,
                        x: Math.max(12, Math.round(d.origX + dx)),
                        y: Math.max(12, Math.round(d.origY + dy)),
                      }
                    : n,
                ),
              });
              if (!d.moved) {
                if (Math.hypot(dx, dy) < 2) return;
                d.moved = true;
                commitGraph(move);
              } else
                setHistory((prev) =>
                  prev.map((g, index) => (index === cursor ? move(g) : g)),
                );
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
          >
            <div
              className="absolute inset-0 origin-top-left"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
            >
              <svg className="pointer-events-none absolute inset-0 h-[1200px] w-[1800px] overflow-visible">
                {graph.edges.map((edge) => {
                  const from = nodeMap.get(edge.from);
                  const to = nodeMap.get(edge.to);
                  if (!from || !to) return null;
                  const x1 = from.x + NODE_WIDTH;
                  const y1 = from.y + NODE_HEIGHT / 2;
                  const x2 = to.x;
                  const y2 = to.y + NODE_HEIGHT / 2;
                  const cx = (x1 + x2) / 2;
                  const path = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
                  return (
                    <g key={edge.id}>
                      <path
                        d={path}
                        fill="none"
                        stroke={
                          edge.branch === "false" ? "#ef4444" : "currentColor"
                        }
                        strokeOpacity={0.42}
                        strokeWidth={2}
                      />
                      {edge.branch ? (
                        <text
                          x={cx}
                          y={(y1 + y2) / 2 - 6}
                          fontSize={10}
                          fill="currentColor"
                          opacity={0.75}
                          textAnchor="middle"
                        >
                          {edge.branch}
                        </text>
                      ) : null}
                    </g>
                  );
                })}
              </svg>

              {graph.nodes.map((node) => {
                const isSelected = node.id === selectedNodeId;
                const isConnectSource = node.id === connectFromId;
                return (
                  <div
                    key={node.id}
                    role="button"
                    tabIndex={0}
                    data-canvas-node={node.id}
                    className={`absolute flex cursor-grab flex-col justify-between rounded-xl border px-3 py-2 text-left transition-shadow ${
                      isSelected
                        ? "border-[var(--tm-accent-text)] bg-surface shadow-md"
                        : "border-[var(--tm-border)] bg-surface/90"
                    }`}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: NODE_WIDTH,
                      height: NODE_HEIGHT,
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedNodeId(node.id);
                      } else if (
                        (e.key === "Delete" || e.key === "Backspace") &&
                        node.kind !== "trigger"
                      ) {
                        e.preventDefault();
                        deleteSelectedNode(node.id);
                      }
                    }}
                    onClick={() => {
                      if (connectFromId && connectFromId !== node.id) {
                        const fromNode = nodeMap.get(connectFromId);
                        const edgeId = `e-${connectFromId}-${node.id}`;
                        commitGraph((cur) => ({
                          ...cur,
                          edges: cur.edges.some(
                            (e) => e.from === connectFromId && e.to === node.id,
                          )
                            ? cur.edges
                            : [
                                ...cur.edges,
                                {
                                  id: edgeId,
                                  from: connectFromId,
                                  to: node.id,
                                  ...(fromNode?.kind === "condition"
                                    ? { branch: connectBranch }
                                    : {}),
                                },
                              ],
                        }));
                        setConnectFromId(null);
                      }
                      setSelectedNodeId(node.id);
                    }}
                    onPointerDown={(e) => {
                      setSelectedNodeId(node.id);
                      if (
                        (e.target as Element).closest("button") ||
                        e.button !== 0
                      )
                        return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      dragRef.current = {
                        nodeId: node.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: node.x,
                        origY: node.y,
                      };
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-content-muted">
                        {node.kind}
                      </span>
                      <button
                        type="button"
                        className="rounded bg-content/10 px-1.5 py-0.5 text-[10px] text-content hover:bg-content/20"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectFromId(isConnectSource ? null : node.id);
                        }}
                      >
                        {isConnectSource ? "Cancel link" : "Link →"}
                      </button>
                    </div>
                    <div className="truncate text-[12.5px] font-semibold text-content">
                      {node.label}{" "}
                      {run?.nodeStates?.[node.id] && (
                        <small> · {run.nodeStates[node.id]}</small>
                      )}
                    </div>
                    <div className="truncate text-[10.5px] text-content-muted">
                      {node.roleOrTeammate ||
                        node.conditionPattern ||
                        node.outputTarget ||
                        "Workflow step"}
                    </div>
                  </div>
                );
              })}
            </div>

            <nav
              aria-label="Workflow minimap"
              className="absolute bottom-2 right-2 h-20 w-32 rounded border border-[var(--tm-border)] bg-surface/90"
            >
              {graph.nodes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  title={n.label}
                  aria-label={`Center on ${n.label}`}
                  className="absolute h-2 w-4 rounded-sm bg-content/50 hover:bg-content"
                  style={{
                    left:
                      (112 * n.x) / Math.max(1, ...graph.nodes.map((v) => v.x)),
                    top:
                      (70 * n.y) / Math.max(1, ...graph.nodes.map((v) => v.y)),
                  }}
                  onClick={() =>
                    setPan({
                      x:
                        (viewport.current?.clientWidth ?? 0) / 2 -
                        (n.x + 90) * zoom,
                      y: 190 - (n.y + 32) * zoom,
                    })
                  }
                />
              ))}
            </nav>
            <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-lg border border-[var(--tm-border)] bg-surface/90 px-2 py-1 text-[10.5px] text-content-muted">
              <span>{graph.nodes.length} nodes</span>
              <span>·</span>
              <span>{graph.edges.length} edges</span>
              <button
                type="button"
                className="ml-1 underline"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 16, y: 16 });
                }}
              >
                Reset view
              </button>
            </div>
          </div>

          <aside className="flex flex-col gap-2.5 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-content">
                Node inspector
              </span>
              {selectedNode && selectedNode.kind !== "trigger" ? (
                <button
                  type="button"
                  className="tm-icon-btn"
                  aria-label="Delete node"
                  onClick={() => deleteSelectedNode()}
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </div>
            {selectedNode ? (
              <>
                <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                  Label
                  <input
                    className="tm-input"
                    value={selectedNode.label}
                    onChange={(e) =>
                      updateSelectedNode({ label: e.target.value })
                    }
                  />
                </label>
                {selectedNode.kind === "agent" ||
                selectedNode.kind === "prompt" ? (
                  <>
                    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                      Role or teammate
                      <input
                        className="tm-input"
                        value={selectedNode.roleOrTeammate ?? ""}
                        onChange={(e) =>
                          updateSelectedNode({ roleOrTeammate: e.target.value })
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                      Prompt template
                      <textarea
                        className="tm-textarea min-h-[84px]"
                        value={selectedNode.promptTemplate ?? ""}
                        onChange={(e) =>
                          updateSelectedNode({ promptTemplate: e.target.value })
                        }
                      />
                    </label>
                  </>
                ) : null}
                {selectedNode.kind === "condition" ? (
                  <>
                    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                      Condition expression
                      <input
                        className="tm-input font-mono text-[11.5px]"
                        value={selectedNode.conditionPattern ?? ""}
                        placeholder='contains("PASS")'
                        onChange={(e) =>
                          updateSelectedNode({
                            conditionPattern: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                      Next outgoing link branch
                      <select
                        aria-label="Condition branch"
                        className="tm-select"
                        value={connectBranch}
                        onChange={(e) =>
                          setConnectBranch(e.target.value as "true" | "false")
                        }
                      >
                        <option value="true">True branch (matches)</option>
                        <option value="false">False branch (else)</option>
                      </select>
                    </label>
                  </>
                ) : null}
                {selectedNode.kind === "output" ? (
                  <label className="flex flex-col gap-1 text-[11px] text-content-muted">
                    Output target
                    <input
                      className="tm-input"
                      value={selectedNode.outputTarget ?? "#crew"}
                      onChange={(e) =>
                        updateSelectedNode({ outputTarget: e.target.value })
                      }
                    />
                  </label>
                ) : null}
              </>
            ) : (
              <p className="text-[12px] text-content-muted">
                Select any node on the canvas to edit its prompt, teammate, or
                branching rule.
              </p>
            )}
          </aside>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary inline-flex items-center gap-1"
            disabled={!validation.valid}
            onClick={handleSave}
          >
            <Sparkles className="size-3.5" />
            Save workflow graph
          </button>
        </div>
      </div>
    </Modal>
  );
}
