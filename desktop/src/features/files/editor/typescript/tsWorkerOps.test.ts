import { describe, expect, it, vi } from "vitest";

import type { TsLanguageService } from "./tsService";
import { executeTsRequest } from "./tsWorkerOps";
import type { TsDocumentRequest } from "./tsServiceProtocol";

function stub(overrides: Partial<TsLanguageService>): TsLanguageService {
  const unexpected = () => {
    throw new Error("unexpected call");
  };
  return {
    update: unexpected,
    remove: unexpected,
    complete: unexpected,
    hover: unexpected,
    signature: unexpected,
    definition: unexpected,
    typeDefinition: unexpected,
    references: unexpected,
    rename: unexpected,
    codeActions: unexpected,
    organizeImports: unexpected,
    inlayHints: unexpected,
    workspaceSymbols: unexpected,
    diagnostics: unexpected,
    symbols: unexpected,
    dispose: unexpected,
    ...overrides,
  };
}

function request(overrides: Partial<TsDocumentRequest>): TsDocumentRequest {
  return {
    id: 1,
    kind: "complete",
    path: "src/a.ts",
    text: "const a = 1;",
    ...overrides,
  } as TsDocumentRequest;
}

describe("executeTsRequest", () => {
  it("answers completion with the service result", () => {
    const complete = vi.fn(() => ({ from: 0, options: [] }));
    const language = stub({ complete });

    const response = executeTsRequest(
      language,
      request({ kind: "complete", offset: 4 }),
    );

    expect(complete).toHaveBeenCalledWith("src/a.ts", 4);
    expect(response).toEqual({ kind: "complete", result: { from: 0, options: [] } });
  });

  it("answers hover and signature help", () => {
    const hover = vi.fn(() => null);
    const signature = vi.fn(() => null);

    expect(
      executeTsRequest(stub({ hover }), request({ kind: "hover", offset: 2 })),
    ).toEqual({ kind: "hover", result: null });
    expect(
      executeTsRequest(
        stub({ signature }),
        request({ kind: "signature", offset: 3 }),
      ),
    ).toEqual({ kind: "signature", result: null });
    expect(hover).toHaveBeenCalledWith("src/a.ts", 2);
    expect(signature).toHaveBeenCalledWith("src/a.ts", 3);
  });

  it("answers the three navigation kinds separately", () => {
    const definition = vi.fn(() => []);
    const typeDefinition = vi.fn(() => []);
    const references = vi.fn(() => []);

    expect(
      executeTsRequest(
        stub({ definition }),
        request({ kind: "definition", offset: 1 }),
      ).kind,
    ).toBe("definition");
    expect(
      executeTsRequest(
        stub({ typeDefinition }),
        request({ kind: "typeDefinition", offset: 2 }),
      ).kind,
    ).toBe("typeDefinition");
    expect(
      executeTsRequest(
        stub({ references }),
        request({ kind: "references", offset: 3 }),
      ).kind,
    ).toBe("references");
    expect(typeDefinition).toHaveBeenCalledWith("src/a.ts", 2);
    expect(references).toHaveBeenCalledWith("src/a.ts", 3);
  });

  it("passes the new name to rename", () => {
    const rename = vi.fn(() => []);
    const language = stub({ rename });

    expect(
      executeTsRequest(
        language,
        request({ kind: "rename", offset: 6, newName: "value" }),
      ),
    ).toEqual({ kind: "rename", result: [] });
    expect(rename).toHaveBeenCalledWith("src/a.ts", 6, "value");
  });

  it("passes both ends of a range to actions and hints", () => {
    const codeActions = vi.fn(() => []);
    const inlayHints = vi.fn(() => []);

    executeTsRequest(
      stub({ codeActions }),
      request({ kind: "codeActions", from: 2, to: 6 }),
    );
    executeTsRequest(
      stub({ inlayHints }),
      request({ kind: "inlayHints", from: 0, to: 12 }),
    );
    expect(codeActions).toHaveBeenCalledWith("src/a.ts", 2, 6);
    expect(inlayHints).toHaveBeenCalledWith("src/a.ts", 0, 12);
  });

  it("answers organize imports and workspace symbols", () => {
    const organizeImports = vi.fn(() => []);
    const workspaceSymbols = vi.fn(() => []);

    expect(
      executeTsRequest(stub({ organizeImports }), request({ kind: "organizeImports" })),
    ).toEqual({ kind: "organizeImports", result: [] });
    expect(
      executeTsRequest(
        stub({ workspaceSymbols }),
        request({ kind: "workspaceSymbols", query: "wid" }),
      ),
    ).toEqual({ kind: "workspaceSymbols", result: [] });
    expect(workspaceSymbols).toHaveBeenCalledWith("wid");
  });

  it("still answers diagnostics and document symbols", () => {
    const diagnostics = vi.fn(() => []);
    const symbols = vi.fn(() => []);

    expect(
      executeTsRequest(stub({ diagnostics }), request({ kind: "diagnostics" })),
    ).toEqual({ kind: "diagnostics", result: [] });
    expect(
      executeTsRequest(stub({ symbols }), request({ kind: "symbols" })),
    ).toEqual({ kind: "symbols", result: [] });
  });
});
