// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AsciiShaderRenderer } from "./asciiShader";

describe("AsciiShaderRenderer", () => {
  it("deletes compiled shaders when createProgram returns null", () => {
    const deleteShader = vi.fn();
    let shaderId = 0;
    const gl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      createShader: vi.fn(() => ({ id: ++shaderId })),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader,
      createProgram: vi.fn(() => null),
    };
    const canvas = {
      getContext: vi.fn(() => gl),
    } as unknown as HTMLCanvasElement;

    expect(AsciiShaderRenderer.create(canvas)).toBeNull();
    expect(deleteShader).toHaveBeenCalledTimes(2);
  });
});
