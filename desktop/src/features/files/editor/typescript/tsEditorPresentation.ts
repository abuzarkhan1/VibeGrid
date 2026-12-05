// FILE: tsEditorPresentation.ts
// Purpose: DOM building blocks for the TypeScript editor surfaces: signature
//          help, inlay hints and the reference/quick-fix menus. Everything the
//          service returns is rendered as text, never as markup.
// Layer: Editor presentation (DOM only)

import { Decoration, WidgetType, type DecorationSet } from "@codemirror/view";
import type { Tooltip } from "@codemirror/view";
import type {
  TsCodeAction,
  TsFileEdits,
  TsInlayHint,
  TsLocation,
  TsSignature,
  TsSignatureHelp,
} from "./tsService";

export type TsMenuItem = {
  label: string;
  run?: () => void;
};

export function renderSignature(help: TsSignatureHelp): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-ts-signature";
  help.signatures.forEach((signature, index) => {
    dom.append(
      renderSignatureItem(
        signature,
        index === help.activeSignature ? help.activeParameter : -1,
      ),
    );
  });
  return dom;
}

function renderSignatureItem(
  signature: TsSignature,
  activeParameter: number,
): HTMLElement {
  const item = document.createElement("div");
  item.className = "cm-ts-signature-item";
  const label = document.createElement("div");
  label.className = "cm-ts-signature-label";
  let cursor = 0;
  signature.parameters.forEach((parameter, index) => {
    const at =
      parameter.label.length === 0
        ? -1
        : signature.label.indexOf(parameter.label, cursor);
    if (at === -1) return;
    label.append(document.createTextNode(signature.label.slice(cursor, at)));
    const part = document.createElement("span");
    part.textContent = parameter.label;
    if (index === activeParameter) part.className = "cm-ts-signature-active";
    label.append(part);
    cursor = at + parameter.label.length;
  });
  label.append(document.createTextNode(signature.label.slice(cursor)));
  item.append(label);
  if (signature.documentation) {
    const documentation = document.createElement("div");
    documentation.className = "cm-ts-signature-doc";
    documentation.textContent = signature.documentation;
    item.append(documentation);
  }
  return item;
}

export function signatureTooltip(
  help: TsSignatureHelp,
  pos: number,
): Tooltip {
  return {
    pos,
    above: true,
    create: () => ({ dom: renderSignature(help) }),
  };
}

export function inlayHintText(hint: TsInlayHint): string {
  return hint.whitespaceAfter ? `${hint.text} ` : hint.text;
}

class InlayHintWidget extends WidgetType {
  constructor(readonly hint: TsInlayHint) {
    super();
  }

  eq(other: InlayHintWidget): boolean {
    return other.hint.text === this.hint.text && other.hint.kind === this.hint.kind;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = `cm-ts-inlay cm-ts-inlay-${this.hint.kind}`;
    span.textContent = inlayHintText(this.hint);
    return span;
  }
}

export function hintDecorations(
  hints: readonly TsInlayHint[],
  docLength: number,
): DecorationSet {
  const ranges = hints
    .filter((hint) => hint.offset >= 0 && hint.offset <= docLength)
    .sort((a, b) => a.offset - b.offset)
    .map((hint) =>
      Decoration.widget({
        widget: new InlayHintWidget(hint),
        side: 1,
      }).range(hint.offset),
    );
  return Decoration.set(ranges, true);
}

export function referenceItems(
  locations: readonly TsLocation[],
  navigate: (location: TsLocation) => void,
  emptyLabel = "No references found.",
): TsMenuItem[] {
  if (locations.length === 0) return [{ label: emptyLabel }];
  return locations.map((location) => ({
    label: `${location.path}:${location.line}:${location.column}`,
    run: () => navigate(location),
  }));
}

export function actionItems(
  actions: readonly TsCodeAction[],
  apply: (edits: TsFileEdits[]) => void,
): TsMenuItem[] {
  if (actions.length === 0) return [{ label: "No quick fixes here." }];
  return actions.map((action) => ({
    label: action.title,
    run: () => apply(action.edits),
  }));
}
