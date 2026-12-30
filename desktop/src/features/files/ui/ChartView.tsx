import vega from "../../../../node_modules/vega/build/vega.min.js?raw";
import lite from "../../../../node_modules/vega-lite/build/vega-lite.min.js?raw";
import { PreviewFrame } from "./PreviewFrame";
import { useMemo } from "react";

export function chartDocument(text: string, isLite: boolean) {
  const literal = JSON.stringify(text).replace(/</g, "\\u003c");
  return `<!doctype html><meta charset="utf-8"><style>
 body{font:13px system-ui;margin:16px}#chart{width:100%}canvas{display:block}#error{white-space:pre-wrap}
 </style><div id="chart"></div><p role="alert" id="error"></p>
 <script>${vega}
 </script><script>${isLite ? lite : ""}
 </script><script>
 (async()=>{
 const input=JSON.parse(${literal});
 const spec=${isLite ? "vegaLite.compile(input).spec" : "input"};
 const loader=vega.loader();
 loader.load=loader.sanitize=async()=>{throw Error("Only embedded data is supported.")};
 const view=new vega.View(vega.parse(spec),{loader,renderer:"canvas",hover:true})
 .initialize("#chart");
 await view.runAsync();
 new ResizeObserver(()=>view.resize().runAsync()).observe(document.querySelector("#chart"));
 })().catch(e=>document.querySelector("#error").textContent="Chart could not render. "+e.message)
 </script>`;
}
export default function ChartView({
  text,
  lite,
}: {
  text: string;
  lite: boolean;
}) {
  const html = useMemo(() => chartDocument(text, lite), [text, lite]);
  return <PreviewFrame mode="chart" html={html} title="Interactive chart" />;
}
