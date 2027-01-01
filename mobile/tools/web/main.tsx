import { createRoot } from "react-dom/client"
import { App } from "../../src/app/App"
import { DemoBar } from "../../src/dev/DemoBar"
import { SCENARIOS } from "../../src/dev/fakeHost"
import { fakePorts } from "../../src/dev/fakePorts"
import { DEFAULTS, type Preferences } from "../../src/state/preferences"
import { livePorts } from "./live"

const params = new URLSearchParams(location.search)
const live = params.get("live") === "1"
const fake = fakePorts({
  scenario: SCENARIOS.find(name => name === params.get("scenario")) ?? "normal",
  paired: params.get("paired") !== "0",
  update: params.get("update") === "1",
})
const prefs: Preferences = {
  ...DEFAULTS,
  lock: params.get("lock") === "1",
  theme: (params.get("theme") ?? "signature") as Preferences["theme"],
  textScale: Number(params.get("scale") ?? 1),
  reducedMotion: params.get("motion") === "0",
}
fake.memory.set("preferences", JSON.stringify(prefs))
if (params.get("lock") === "1") fake.guard.authenticate = async () => "cancelled"
const link = params.get("link")
if (link) fake.device.launchLink = async () => link
if (params.get("share") === "1")
  fake.picker.takeShared = async () => ({
    text: "Compare this receipt with the cart",
    files: await fake.picker.photos(1),
  })

const ports = live ? livePorts(`${location.origin}/gateway`) : fake
Object.assign(window, { ports })
const root = document.getElementById("root")
if (root)
  createRoot(root).render(
    <App ports={ports} demo={params.get("demo") === "1" && !live ? <DemoBar host={fake.host} /> : null} />,
  )
