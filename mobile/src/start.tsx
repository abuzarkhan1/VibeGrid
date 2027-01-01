import { App } from "./app/App"
import { nativePorts } from "./native/ports"

type Demo = typeof import("./dev")

function launch() {
  if (nativePorts.device.build.flavor !== "fixture") return () => <App ports={nativePorts} />
  const { demo } = require("./dev") as Demo
  const { ports, host } = demo(nativePorts)
  const { DemoBar } = require("./dev/DemoBar") as typeof import("./dev/DemoBar")
  return () => <App ports={ports} demo={<DemoBar host={host} />} />
}

export const start = launch()
