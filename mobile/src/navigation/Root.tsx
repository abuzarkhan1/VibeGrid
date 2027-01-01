import { createBottomTabNavigator } from "@react-navigation/bottom-tabs"
import {
  type InitialState,
  NavigationContainer,
  StackActions,
  type Theme as NavigationTheme,
  useNavigationContainerRef,
} from "@react-navigation/native"
import { createNativeStackNavigator, type NativeStackNavigationOptions } from "@react-navigation/native-stack"
import { type ComponentType, useCallback, useEffect, useMemo, useRef } from "react"
import { useStore } from "zustand"
import { keys } from "../api/connection"
import type { Bootstrap } from "../api/generated/contract"
import { useApp, useBootstrapPart, useHosts, useLock, useMaybeSession, usePorts } from "../app/context"
import { shouldIntroduce } from "../app/releases"
import { AppLock, Cover } from "../screens/AppLock"
import { Home } from "../screens/Home"
import { Inbox } from "../screens/Inbox"
import { Projects } from "../screens/Projects"
import { Settings } from "../screens/Settings"
import { Paired } from "../screens/Paired"
import { Repair, Splash } from "../screens/Splash"
import { Welcome } from "../screens/Welcome"
import { useLook, useOverlays, useWindowClass } from "../ui"
import { family } from "../ui/typography"
import { duration } from "../ui/motion"
import { type Destination, parseLink, resolveLink } from "./intents"
import { openTab, type RouteName, type Routes, ROOTS, type TabName, TABS } from "./routes"
import { PAIRED, PAIRING } from "./screens"
import { TabBar } from "./TabBar"

const Stack = createNativeStackNavigator()
const Tab = createBottomTabNavigator()
const FIRST: Record<TabName, ComponentType> = {
  HomeTab: Home,
  ProjectsTab: Projects,
  InboxTab: Inbox,
  SettingsTab: Settings,
}

function useStackOptions(): NativeStackNavigationOptions {
  const { theme, reduced } = useLook()
  return {
    headerShown: false,
    animation: reduced ? "none" : "slide_from_right",
    animationDuration: duration.emphasis,
    contentStyle: { backgroundColor: theme.canvas },
    navigationBarColor: "transparent",
  }
}

const RISING = new Set<string>(["Terminal", "Preview", "NewChat", "Editor"])

const entrance = (name: string): NativeStackNavigationOptions | undefined =>
  name === "ImageViewer"
    ? { animation: "fade" }
    : RISING.has(name)
    ? { animation: "slide_from_bottom" }
    : undefined

function TabStack({ tab }: { tab: TabName }) {
  const options = useStackOptions()
  const { reduced } = useLook()
  return (
    <Stack.Navigator screenOptions={options}>
      <Stack.Screen name={ROOTS[tab]} component={FIRST[tab]} />
      {Object.entries(PAIRED).map(([name, load]) => (
        <Stack.Screen
          key={name}
          name={name}
          getComponent={load}
          options={reduced ? undefined : entrance(name)}
        />
      ))}
    </Stack.Navigator>
  )
}

const stacks = Object.fromEntries(
  TABS.map(tab => {
    const Named = () => <TabStack tab={tab} />
    Named.displayName = tab
    return [tab, Named]
  }),
) as unknown as Record<TabName, ComponentType>

const countPending = (bootstrap: Bootstrap) => bootstrap.pending.length

function Main() {
  const rail = useWindowClass() !== "compact"
  const { reduced } = useLook()
  const waiting = useBootstrapPart(countPending) ?? 0
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        animation: reduced ? "none" : "fade",
        tabBarPosition: rail ? "left" : "bottom",
        popToTopOnBlur: false,
      }}
      tabBar={props => <TabBar {...props} rail={rail} waiting={waiting} />}
    >
      {TABS.map(tab => (
        <Tab.Screen key={tab} name={tab} component={stacks[tab]} />
      ))}
    </Tab.Navigator>
  )
}

function Setup() {
  const options = useStackOptions()
  return (
    <Stack.Navigator screenOptions={options}>
      <Stack.Screen name="Welcome" component={Welcome} />
      {Object.entries(PAIRING).map(([name, load]) => (
        <Stack.Screen key={name} name={name} getComponent={load} />
      ))}
    </Stack.Navigator>
  )
}

const GONE: Record<Extract<Destination, { reason: unknown }>["reason"], string> = {
  other_host: "That alert is from another computer. Switch to it to see it.",
  gone: "That is no longer available on this phone.",
  waiting: "Connect to your computer to open that.",
}

export function Root() {
  const app = useApp()
  const { device } = usePorts()
  const { theme } = useLook()
  const { toast } = useOverlays()
  const { ready } = useStore(app.current)
  const session = useMaybeSession()
  const { corrupt } = useHosts()
  const lock = useLock()
  const ref = useNavigationContainerRef<Routes>()
  const hostId = session?.host.hostId ?? null
  const kept = useRef<{ hostId: string | null; state?: InitialState }>({ hostId: null })
  if (kept.current.hostId !== hostId) kept.current = { hostId }
  const open = ready && !corrupt && !(session && lock.locked)

  const colors = useMemo<NavigationTheme>(
    () => ({
      dark: theme.dark,
      colors: {
        primary: theme.action,
        background: theme.canvas,
        card: theme.surface,
        text: theme.text,
        border: theme.line,
        notification: theme.attention,
      },
      fonts: {
        regular: { fontFamily: family.regular, fontWeight: "400" },
        medium: { fontFamily: family.medium, fontWeight: "500" },
        bold: { fontFamily: family.strong, fontWeight: "700" },
        heavy: { fontFamily: family.strong, fontWeight: "700" },
      },
    }),
    [theme],
  )

  const push = useCallback(
    (name: RouteName, params?: object) => ref.isReady() && ref.dispatch(StackActions.push(name, params)),
    [ref],
  )

  const follow = useCallback(async () => {
    const { next } = app.links.getState()
    if (!next || !ref.isReady()) return
    if (!session) {
      app.links.setState({ next: null })
      return
    }
    const link = parseLink(next)
    const read = () => app.queries.getQueryData<Bootstrap>(keys.bootstrap(session.host.hostId))
    for (let tries = 0; link && "id" in link && !read() && tries < 40; tries += 1)
      await new Promise(resolve => setTimeout(resolve, 250))
    if (app.links.getState().next !== next || !ref.isReady()) return
    app.links.setState({ next: null })
    if (!link) return
    const target = resolveLink(link, session.host.hostId, read())
    if (target.screen === "Unavailable") toast(GONE[target.reason])
    else if (target.screen === "Home") openTab(ref, "HomeTab")
    else if (target.screen === "Inbox")
      openTab(ref, "InboxTab", "decisionId" in target ? { decisionId: target.decisionId } : undefined)
    else if (target.screen === "Thread")
      push("Thread", { projectId: target.projectId, sessionId: target.sessionId })
    else push(target.screen)
  }, [app, push, ref, session, toast])

  const shared = useStore(app.shared, view => view.value)
  const link = useStore(app.links, view => view.next)
  const arrive = useCallback(() => {
    void follow()
    if (session && app.shared.getState().value) push("ShareDraft")
  }, [app, follow, push, session])
  useEffect(() => {
    if (open && (link || shared)) arrive()
  }, [open, link, shared, arrive])

  useEffect(
    () =>
      device.onShortcut(name => {
        if (!open || !session || !ref.isReady()) return
        if (name === "search" && ref.getCurrentRoute()?.name !== "Search") push("Search")
        if (name === "new" && ref.getCurrentRoute()?.name !== "NewChat") push("NewChat")
      }),
    [device, open, push, ref, session],
  )

  const pending = useBootstrapPart(countPending)
  const introduced = useRef(false)
  useEffect(() => {
    if (!open || introduced.current || (session && pending === undefined)) return
    introduced.current = true
    const { versionName } = device.build
    const { seenVersion } = app.prefs.get()
    if (shouldIntroduce(versionName, seenVersion, { paired: !!session, pending: pending ?? 0 }))
      push("WhatsNew")
    else if (seenVersion === null) app.prefs.set({ seenVersion: versionName })
  }, [app, device, open, pending, push, session])

  if (!ready) return <Splash />
  if (corrupt) return <Repair />
  if (!open) return <AppLock />
  return (
    <>
      <NavigationContainer
        key={hostId ?? "setup"}
        ref={ref}
        theme={colors}
        initialState={kept.current.state}
        onReady={arrive}
        onStateChange={state => {
          kept.current = { hostId, state }
        }}
      >
        {session ? <Main /> : <Setup />}
      </NavigationContainer>
      <Paired />
      {lock.covered && session ? <Cover /> : null}
    </>
  )
}
