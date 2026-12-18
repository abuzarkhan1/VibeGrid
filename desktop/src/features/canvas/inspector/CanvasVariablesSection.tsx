// Work-level design tokens editor for the Design Canvas inspector. Rows edit
// color, font and space variables that are exported as CSS custom properties
// and replaced with `var(--name)` in code export when a literal matches.

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "../../../shared/ui/icons";
import { newCanvasId } from "../model/canvasIds";
import type { CanvasVariable, CanvasVariableKind } from "../model/types";
import { InspectorSection, MiniButton } from "./inspectorFields";

const MAX_VARIABLES = 64;
const MAX_NAME_LENGTH = 48;
const MAX_VALUE_LENGTH = 200;
const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const KIND_OPTIONS: ReadonlyArray<{ value: CanvasVariableKind; label: string }> = [
  { value: "color", label: "Color" },
  { value: "font", label: "Font" },
  { value: "space", label: "Space" },
];

const KIND_PLACEHOLDER: Record<CanvasVariableKind, string> = {
  color: "#0f172a",
  font: "Inter, sans-serif",
  space: "16px",
};

const FIELD_CLASS =
  "h-7 min-w-0 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent disabled:opacity-60";

interface VariableRow {
  id: string;
  name: string;
  kind: CanvasVariableKind;
  value: string;
}

function toRows(variables: readonly CanvasVariable[]): VariableRow[] {
  return variables.map((variable) => ({
    id: variable.id && variable.id.length > 0 ? variable.id : newCanvasId("var"),
    name: variable.name,
    kind: variable.kind,
    value: variable.value,
  }));
}

function serialize(variables: readonly CanvasVariable[]): string {
  return JSON.stringify(
    variables.map((variable) => [
      variable.id ?? "",
      variable.name,
      variable.kind,
      variable.value,
    ]),
  );
}

function rowPayload(rows: readonly VariableRow[]): CanvasVariable[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name.trim(),
    kind: row.kind,
    value: row.value.trim(),
  }));
}

function nameError(rows: readonly VariableRow[], index: number): string | null {
  const name = rows[index]?.name.trim() ?? "";
  if (!name) return "Name is required";
  if (name.length > MAX_NAME_LENGTH) {
    return `Name must be at most ${MAX_NAME_LENGTH} characters`;
  }
  if (!NAME_PATTERN.test(name)) {
    return "Use lowercase letters, digits and single hyphens";
  }
  const duplicate = rows.some(
    (row, rowIndex) => rowIndex !== index && row.name.trim() === name,
  );
  return duplicate ? `--${name} is already defined` : null;
}

function valueError(row: VariableRow): string | null {
  const value = row.value.trim();
  if (!value) return "Value is required";
  if (value.length > MAX_VALUE_LENGTH) {
    return `Value must be at most ${MAX_VALUE_LENGTH} characters`;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return "Value must not contain control characters";
  }
  return null;
}

function nextVariableName(rows: readonly VariableRow[]): string {
  const names = new Set(rows.map((row) => row.name.trim()));
  for (let index = 1; index <= MAX_VARIABLES; index += 1) {
    const candidate = `token-${index}`;
    if (!names.has(candidate)) return candidate;
  }
  return `token-${Date.now().toString(36)}`;
}

export function CanvasVariablesSection({
  variables,
  disabled = false,
  onChange,
}: {
  variables: readonly CanvasVariable[];
  disabled?: boolean;
  onChange(variables: CanvasVariable[]): void;
}) {
  const [rows, setRows] = useState<VariableRow[]>(() => toRows(variables));
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const lastSentRef = useRef(serialize(variables));
  const incoming = serialize(variables);

  // Adopt server state whenever it differs from what this editor last sent
  // (a rejected write refetches the work and snaps the rows back).
  useEffect(() => {
    if (incoming === lastSentRef.current) return;
    lastSentRef.current = incoming;
    setRows(toRows(variables));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const commit = (next: VariableRow[]) => {
    setRows(next);
    rowsRef.current = next;
    const payload = rowPayload(next);
    lastSentRef.current = serialize(payload);
    onChange(payload);
  };

  const updateRow = (index: number, patch: Partial<VariableRow>) => {
    const next = rowsRef.current.map((row, rowIndex) =>
      rowIndex === index ? { ...row, ...patch } : row,
    );
    rowsRef.current = next;
    setRows(next);
  };

  const commitRow = (index: number) => {
    const current = rowsRef.current;
    const row = current[index];
    if (!row) return;
    if (nameError(current, index) || valueError(row)) return;
    const payload = rowPayload(current);
    if (serialize(payload) === serialize(variables)) return;
    commit(current);
  };

  const addRow = () => {
    if (disabled || rows.length >= MAX_VARIABLES) return;
    const row: VariableRow = {
      id: newCanvasId("var"),
      name: nextVariableName(rows),
      kind: "color",
      value: "#ffffff",
    };
    commit([...rows, row]);
  };

  const removeRow = (index: number) => {
    if (disabled) return;
    commit(rows.filter((_, rowIndex) => rowIndex !== index));
  };

  const changeKind = (index: number, kind: CanvasVariableKind) => {
    updateRow(index, { kind });
    const next = rowsRef.current;
    if (!nameError(next, index) && next[index] && !valueError(next[index])) {
      commit(next);
    }
  };

  return (
    <InspectorSection
      title="Design tokens"
      testId="variables"
      action={
        <MiniButton
          label="Add design token"
          title="Add design token"
          testId="variable-add"
          disabled={disabled || rows.length >= MAX_VARIABLES}
          onClick={addRow}
        >
          <Plus className="size-3" strokeWidth={1.75} />
        </MiniButton>
      }
    >
      {rows.length === 0 ? (
        <p className="text-[11px] text-content-muted">
          No tokens yet. Matching values export as var(--name).
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {rows.map((row, index) => {
            const nameProblem = nameError(rows, index);
            const valueProblem = valueError(row);
            return (
              <div
                key={row.id}
                data-variable-row={index}
                className="rounded-md border border-stroke bg-content/[.02] p-1.5"
              >
                <div className="flex items-center gap-1.5">
                  <select
                    data-variable-field="kind"
                    aria-label={`Token ${index + 1} kind`}
                    value={row.kind}
                    disabled={disabled}
                    onChange={(event) =>
                      changeKind(index, event.target.value as CanvasVariableKind)
                    }
                    className={`${FIELD_CLASS} w-[62px] shrink-0`}
                  >
                    {KIND_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-stroke px-1.5 focus-within:border-accent">
                    <span className="shrink-0 text-[11px] text-content-muted">
                      --
                    </span>
                    <input
                      data-variable-field="name"
                      aria-label={`Token ${index + 1} name`}
                      aria-invalid={nameProblem ? true : undefined}
                      value={row.name}
                      disabled={disabled}
                      placeholder="color-surface"
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(event) =>
                        updateRow(index, { name: event.target.value })
                      }
                      onBlur={() => commitRow(index)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          commitRow(index);
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-full min-w-0 flex-1 bg-transparent font-mono text-[11px] text-content outline-none placeholder:text-content-muted"
                    />
                  </label>
                  <button
                    type="button"
                    data-variable-remove={index}
                    title="Remove token"
                    aria-label="Remove token"
                    disabled={disabled}
                    onClick={() => removeRow(index)}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
                  >
                    <X className="size-3.5" strokeWidth={1.75} />
                  </button>
                </div>
                <input
                  data-variable-field="value"
                  aria-label={`Token ${index + 1} value`}
                  aria-invalid={valueProblem ? true : undefined}
                  value={row.value}
                  disabled={disabled}
                  placeholder={KIND_PLACEHOLDER[row.kind]}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) =>
                    updateRow(index, { value: event.target.value })
                  }
                  onBlur={() => commitRow(index)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitRow(index);
                      event.currentTarget.blur();
                    }
                  }}
                  className={`${FIELD_CLASS} mt-1.5 w-full font-mono text-[11px]`}
                />
                {nameProblem || valueProblem ? (
                  <p
                    role="alert"
                    data-variable-error={index}
                    className="mt-1 text-[11px] text-state-danger"
                  >
                    {nameProblem ?? valueProblem}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </InspectorSection>
  );
}
