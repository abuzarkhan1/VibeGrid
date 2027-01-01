import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../..")
const { chromium } = createRequire(resolve(root, "../desktop/package.json"))("@playwright/test")
const option = (name, fallback) =>
  process.argv.find(item => item.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const only = option("only", "").split(",").filter(Boolean)
const themes = option("themes", "signature-dark,signature-light").split(",")
const out = resolve(option("out", join(root, "build/screens")))
const scale = option("scale", "1")
const [width, height] = option("size", "360x800").split("x").map(Number)
const base = "http://127.0.0.1:5199"

const label = name => page => page.getByLabel(name, { exact: true }).last().click()
const text = name => page => page.getByText(name, { exact: true }).last().click()
const role = name => page => page.getByRole("button", { name }).last().click()
const id = name => page => page.getByTestId(name).last().click()
const tab = name => id(`Tab.${name}Tab`)
const chat = id("Home.session.guide")
const waiting = async page => {
  await tab("Projects")(page)
  await role(/^Shop/)(page)
  await role(/^Checkout total/)(page)
}
const settings = name => [tab("Settings"), role(new RegExp(`^${name}`))]
const shop = [tab("Projects"), role(/^Shop/)]

const NOISE = /BackHandler is not supported|Invalid style property of "direction"/

const fill = (name, value) => page => page.getByLabel(name, { exact: true }).last().fill(value)
const manual = [role("Set up"), role("Scan the code"), role("Enter the code instead")]

export const SCREENS = [
  ["01-welcome", [], { paired: 0 }],
  ["02-network", [role(/^(Set up|Get started|Start)/)], { paired: 0 }],
  ["03-scan", [role("Set up"), role("Scan the code")], { paired: 0 }],
  ["04-manual", manual, { paired: 0 }],
  [
    "05-pairing",
    [
      ...manual,
      fill("Computer address", "studio.fixture.ts.net"),
      fill("Code", "ABCDE-FGHJK-MNPQR-STVWX-YZ234"),
      id("ManualPair.connect"),
    ],
    { paired: 0 },
  ],
  ["06-home", []],
  ["06-home-empty", [], { scenario: "empty" }],
  ["06-home-offline", [], { scenario: "offline" }],
  ["06-home-removed", [], { scenario: "revoked" }],
  ["07-projects", [tab("Projects")]],
  ["08-project", shop],
  ["09-thread", [waiting]],
  ["09-thread-running", [chat]],
  ["10-inbox", [tab("Inbox")]],
  ["11-changes", [...shop, text("Changes")]],
  ["12-diff", [...shop, text("Changes"), role(/^src\/cart\/cart\.ts/)]],
  ["13-new-chat", [id("Home.new")]],
  ["14-connection", settings("Studio Mac")],
  ["15-settings", [tab("Settings")]],
  ["16-search", [label("Search"), fill("Search chats", "cart"), role("Search messages and files")]],
  ["17-files", [...shop, role(/^Files/)]],
  ["18-reader", [...shop, role(/^Files/), role(/^README/)]],
  ["19-editor", [...shop, role(/^Files/), role(/^README/), label("Edit")]],
  ["20-alerts", settings("Alerts")],
  ["21-git", [...shop, text("Changes"), role(/^Stage, commit/)]],
  ["22-terminal", [...shop, role(/^Terminal/), role("Open terminal"), role("Open")]],
  ["23-preview", [...shop, role(/^Preview/)]],
  ["24-computers", settings("Computers")],
  ["26-lock", [], { lock: 1 }],
  ["27-activity", settings("Agent activity")],
  ["28-providers", settings("Agents and models")],
  ["29-usage", settings("Usage and limits")],
  ["30-crew", settings("Crew")],
  ["31-subagent", [...settings("Crew"), role(/^Link checker/)]],
  ["32-tasks", [...settings("Agent activity"), label("Tasks")]],
  ["33-attachment", [waiting, label("Add to message"), role(/^Photo/), role(/cart-total/)]],
  ["34-image", [waiting, page => page.getByLabel("cart-total.png").last().click()]],
  ["36-details", [waiting, label("Chat details")]],
  ["37-archived", [tab("Projects"), label("Archived chats")]],
  ["38-bookmarks", settings("Bookmarks")],
  ["39-appearance", settings("Appearance")],
  ["40-theme-editor", [...settings("Appearance"), role("Make your own theme")]],
  ["41-accessibility", settings("Accessibility")],
  ["42-security", settings("Security and privacy")],
  ["43-history", [...settings("Security and privacy"), role(/^History of this phone/)]],
  ["44-storage", settings("Storage")],
  ["45-troubleshoot", [...settings("Help"), role(/^Fix connection/)]],
  ["46-automations", [...shop, role(/^Automations/)]],
  ["47-updates", settings("Updates")],
  ["47-updates-home", [], { update: 1 }],
  ["47-updates-settings", [tab("Settings")], { update: 1 }],
  ["47-updates-offer", [id("UpdateStrip")], { update: 1 }],
  ["47-updates-progress", [id("UpdateStrip"), id("Updates.action")], { update: 1 }],
  [
    "47-updates-allow",
    [
      id("UpdateStrip"),
      id("Updates.action"),
      page => page.getByText("Let VibeGrid install updates").waitFor({ timeout: 9000 }),
    ],
    { update: 1 },
  ],
  ["48-help", settings("Help")],
  ["49-about", settings("About and licences")],
  ["50-whats-new", settings("What’s new")],
  ["51-share", [], { share: 1 }],
  ["52-playground", [id("Demo.bar")], { demo: 1 }],
]

const server = spawn("npx", ["vite", "preview", "--config", join(here, "vite.config.mts")], {
  cwd: root,
  stdio: "ignore",
  detached: true,
})
const stop = () => {
  try {
    process.kill(-server.pid)
  } catch {}
}
process.on("exit", stop)
for (let tries = 0; tries < 60; tries += 1) {
  if (
    await fetch(base)
      .then(answer => answer.ok)
      .catch(() => false)
  )
    break
  await new Promise(done => setTimeout(done, 250))
}

mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
let failures = 0
for (const theme of themes) {
  for (const [name, steps, extra = {}] of SCREENS) {
    if (only.length && !only.some(item => name.startsWith(item))) continue
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    page.on(
      "console",
      message =>
        message.type() === "error" &&
        !NOISE.test(message.text()) &&
        errors.push(message.text().slice(0, 300)),
    )
    const query = new URLSearchParams({ theme, scale, motion: "0", ...extra })
    let step = 0
    try {
      await page.goto(`${base}/?${query}`)
      await page.waitForTimeout(900)
      for (; step < steps.length; step += 1) {
        await steps[step](page)
        await page.waitForTimeout(500)
      }
      await page.waitForTimeout(500)
    } catch (error) {
      errors.push(`step ${step + 1}: ${String(error.message).split("\n")[0]}`)
    }
    await page.screenshot({ path: join(out, `${name}.${theme}.png`) })
    if (errors.length) {
      failures += 1
      console.log(`${name} ${theme}\n  ${[...new Set(errors)].slice(0, 4).join("\n  ")}`)
    }
    await page.close()
  }
}
await browser.close()
stop()
console.log(failures ? `${failures} screens reported errors` : "Every screen opened without errors")
process.exit(failures ? 1 : 0)
