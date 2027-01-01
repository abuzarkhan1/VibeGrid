import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native"
import { AppState as NativeAppState } from "react-native"
import { App } from "../src/app/App"
import { fakePorts } from "../src/dev/fakePorts"

const AppState = NativeAppState as unknown as { addEventListener: jest.Mock }

jest.setTimeout(20000)
const long = { timeout: 8000 }

async function open(options: Parameters<typeof fakePorts>[0] = {}, preferences: object = {}) {
  const ports = fakePorts({ stepMs: 5, secure: false, ...options })
  ports.memory.set(
    "preferences",
    JSON.stringify({ seenVersion: "0.1.0", reducedMotion: true, ...preferences }),
  )
  await render(<App ports={ports} />)
  return ports
}
const press = async (id: string) => fireEvent.press(await screen.findByTestId(id, {}, long))

afterEach(async () => {
  await cleanup()
})

test("a phone that is not paired starts at the welcome screen", async () => {
  await open({ paired: false })
  expect(await screen.findByTestId("Screen.01", {}, long)).toBeTruthy()
  await press("Welcome.start")
  expect(await screen.findByText("Connect your devices", {}, long)).toBeTruthy()
})

test("a refused camera can be allowed again, and the typed code leads back to scanning", async () => {
  const ports = fakePorts({ stepMs: 5, secure: false, paired: false })
  const openSettings = jest.fn(async () => undefined)
  const permit = jest.fn().mockResolvedValueOnce("denied").mockResolvedValueOnce("blocked")
  await render(<App ports={{ ...ports, permit, openSettings }} />)
  await press("Welcome.start")
  await press("Network.ready")
  await fireEvent.press(await screen.findByText("Use the camera", {}, long))
  expect(await screen.findByText("The camera is off", {}, long)).toBeTruthy()
  await press("Scan.manual")
  await press("ManualPair.scan")
  await fireEvent.press(await screen.findByText("Use the camera", {}, long))
  await fireEvent.press(await screen.findByText("Open Android settings", {}, long))
  expect(openSettings).toHaveBeenCalledTimes(1)
})

test("Home shows what needs an answer first", async () => {
  await open()
  expect(await screen.findByTestId("Home.pending.ask-tests", {}, long)).toBeTruthy()
  expect(screen.getByText("Writing guide")).toBeTruthy()
})

test("one message is sent once when the answer from the computer is lost", async () => {
  const ports = await open({ scenario: "lostAck" })
  await press("Home.session.fixture")
  await fireEvent.changeText(await screen.findByTestId("Thread.composer", {}, long), "Review cart totals")
  const send = screen.getByTestId("Thread.send")
  await fireEvent.press(send)
  await fireEvent.press(send)
  await waitFor(() => expect(ports.host.calls).toBe(1), long)
  await screen.findByText("Sent", {}, long)
  expect(ports.host.calls).toBe(1)
})

test("a request is answered once and leaves the inbox", async () => {
  const ports = await open()
  await press("Home.pending.ask-tests")
  const allow = await screen.findByTestId("Decision.allow", {}, long)
  await fireEvent.press(allow)
  await fireEvent.press(allow)
  await waitFor(() => expect(ports.host.calls).toBe(1), long)
  await waitFor(() => expect(ports.host.pending.some(item => item.id === "ask-tests")).toBe(false), long)
})

test("an answer given on the computer first is shown as such", async () => {
  await open({ scenario: "answeredFirst" })
  await press("Home.pending.ask-tests")
  await press("Decision.allow")
  expect(await screen.findByText("Already answered on your computer", {}, long)).toBeTruthy()
  expect(screen.queryByTestId("Decision.allow")).toBeNull()
})

test("a file that changed on the computer is not overwritten", async () => {
  const ports = await open({ scenario: "fileChanged" })
  await press("Tab.ProjectsTab")
  await press("Projects.p-shop")
  await fireEvent.press(await screen.findByText("Files", {}, long))
  await fireEvent.press(await screen.findByText("README.md", {}, long))
  await press("Reader.edit")
  await fireEvent.changeText(await screen.findByTestId("Editor.text", {}, long), "# Mine")
  await press("Editor.review")
  await press("Editor.save")
  expect(await screen.findByText("This file changed on your computer", {}, long)).toBeTruthy()
  expect(screen.getByTestId("Editor.text").props.value).toBe("# Mine")
  expect(ports.host.files.get("f-readme")?.text).toContain("Changed on the computer.")
})

test("the editor waits for the latest copy before anything can be typed", async () => {
  const ports = await open()
  await press("Tab.ProjectsTab")
  await press("Projects.p-shop")
  await fireEvent.press(await screen.findByText("Files", {}, long))
  await fireEvent.press(await screen.findByText("README.md", {}, long))
  await screen.findByTestId("Reader.edit", {}, long)
  await press("Reader.edit")
  const box = await screen.findByTestId("Editor.text", {}, long)
  expect(box.props.value).toBe(ports.host.files.get("f-readme")?.text)
})

test("a locked app shows nothing from the computer", async () => {
  const ports = fakePorts({ stepMs: 5 })
  ports.memory.set("preferences", JSON.stringify({ seenVersion: "0.1.0" }))
  ports.guard.authenticate = async () => "cancelled"
  await render(<App ports={ports} />)
  expect(await screen.findByTestId("Screen.26", {}, long)).toBeTruthy()
  expect(screen.queryByText("Checkout total")).toBeNull()
})

test("removed access hides chats and says what to do", async () => {
  await open({ scenario: "revoked" })
  expect((await screen.findAllByText("Access removed", {}, long)).length).toBeGreaterThan(0)
  expect(screen.queryByTestId("Home.session.fixture")).toBeNull()
})

test("an update is offered on Home and installs from one screen", async () => {
  const ports = await open({ update: true })
  await press("UpdateStrip")
  expect(await screen.findByText("VibeGrid 0.2.0", {}, long)).toBeTruthy()
  await press("Updates.action")
  expect(await screen.findByText("Let VibeGrid install updates", {}, long)).toBeTruthy()
  const install = jest.spyOn(ports.updater, "install")
  await ports.updater.allow()
  const change = AppState.addEventListener.mock.calls.filter(([name]) => name === "change").at(-1)
  change?.[1]("active")
  await waitFor(() => expect(install).toHaveBeenCalledTimes(1), long)
  expect(await screen.findByText("Confirm the update", {}, long)).toBeTruthy()
})

test("a hidden update leaves Home and stays in Settings", async () => {
  await open({ update: true })
  await press("UpdateStrip.hide")
  await waitFor(() => expect(screen.queryByTestId("UpdateStrip")).toBeNull(), long)
  await press("Tab.SettingsTab")
  expect(await screen.findByText("0.2.0 is available", {}, long)).toBeTruthy()
})

test("every bottom tab opens its own screen", async () => {
  await open()
  await screen.findByTestId("Screen.06", {}, long)
  for (const [tab, view] of [
    ["ProjectsTab", "Screen.07"],
    ["InboxTab", "Screen.10"],
    ["SettingsTab", "Screen.15"],
  ]) {
    await press(`Tab.${tab}`)
    expect(await screen.findByTestId(view as string, {}, long)).toBeTruthy()
  }
})
