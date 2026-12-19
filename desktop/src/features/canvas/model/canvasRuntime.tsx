import { CanvasEventBridge } from "./canvasEvents";
import { CanvasRenderResponder } from "../export/canvasRenderChannel";

export function CanvasRuntime() {
  return (
    <>
      <CanvasEventBridge />
      <CanvasRenderResponder />
    </>
  );
}
