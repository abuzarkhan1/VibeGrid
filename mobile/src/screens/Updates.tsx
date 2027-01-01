import {
  Download,
  ExternalLink,
  Laptop,
  RefreshCw,
  Settings2,
  Smartphone,
  Sparkles,
} from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import { useBootstrap, useConnection, useMaybeSession, usePorts } from "../app/context"
import { LINKS, PROTOCOL } from "../app/links"
import { RELEASES } from "../app/releases"
import { olderThan, problemCopy, versionLabel } from "../app/updates"
import { useUpdates } from "../app/useUpdates"
import { ago } from "../features/chat/blocks"
import { bytes } from "../features/files/text"
import { UpdateRing } from "../features/settings/UpdateRing"
import { useOpen } from "../features/settings/useOpen"
import { useNav } from "../navigation/routes"
import {
  appear,
  Banner,
  Button,
  Detail,
  Row,
  Screen,
  Section,
  size,
  space,
  ToggleRow,
  Txt,
  useLook,
  Wash,
} from "../ui"

const megabytes = (value: number) => (value / 1048576).toFixed(1)

function useCopy() {
  const { clock } = usePorts()
  const { updates, offer, step, received, checkedAt } = useUpdates()
  if (!updates.supported)
    return {
      title: "This is a test build",
      detail: "It can not update itself. Get the released app from the website.",
    }
  if (step === "checking") return { title: "Checking", detail: "Asking thevibegrid.com" }
  if (!offer)
    return checkedAt
      ? { title: "You’re up to date", detail: `Checked ${ago(checkedAt, clock.now())}` }
      : { title: "Look for a new version", detail: "Updates come from thevibegrid.com" }
  switch (step) {
    case "downloading":
      return {
        title: `Downloading ${offer.version}`,
        detail: `${megabytes(received)} of ${megabytes(offer.bytes)} MB`,
      }
    case "verifying":
      return { title: "Checking the file", detail: "Making sure it is the real VibeGrid" }
    case "ready":
      return { title: "Ready to install", detail: "VibeGrid closes to finish. Open it again after that." }
    case "allow":
      return {
        title: "Let VibeGrid install updates",
        detail: "Android asks for this once. Turn on “Allow from this source”, then come back.",
      }
    case "installing":
      return { title: "Confirm the update", detail: "Android asks you to choose Update." }
    case "done":
      return { title: "Installed", detail: "Open VibeGrid again to use it." }
    default:
      return {
        title: `VibeGrid ${offer.version}`,
        detail: `${bytes(offer.bytes)} · Your pairing and drafts stay`,
      }
  }
}

function useAction() {
  const open = useOpen()
  const { updates, offer, step, problem } = useUpdates()
  if (!updates.supported)
    return {
      label: "Open the download page",
      icon: ExternalLink,
      run: () => open(LINKS.download, "Open the download page?"),
    }
  if (!offer || step === "checking")
    return {
      label: "Check for updates",
      icon: RefreshCw,
      busy: step === "checking",
      run: () => updates.check(),
    }
  if (step === "downloading") return { label: "Cancel", quiet: true, run: () => updates.stop() }
  if (step === "verifying") return { label: "Install", busy: true, run: () => undefined }
  if (step === "ready") return { label: "Install", run: () => updates.install() }
  if (step === "allow") return { label: "Open Android settings", icon: Settings2, run: () => updates.allow() }
  if (step === "installing") return { label: "Ask again", quiet: true, run: () => updates.install() }
  if (step === "done") return null
  if (problem === "signature")
    return {
      label: "Open the download page",
      icon: ExternalLink,
      run: () => open(LINKS.download, "Open the download page?"),
    }
  return {
    label: problem ? "Try again" : "Download and install",
    icon: Download,
    run: () => updates.download(),
  }
}

export function Updates() {
  const nav = useNav()
  const { reduced } = useLook()
  const { build } = usePorts().device
  const session = useMaybeSession()
  const bootstrap = useBootstrap()
  const view = useConnection()
  const open = useOpen()
  const { updates, offer, step, received, problem, checkedAt, automatic } = useUpdates()
  const { title, detail } = useCopy()
  const action = useAction()
  const old = view?.state === "update_required"
  const moving = step === "downloading" || step === "verifying"
  const part = offer && (moving || step !== "idle") ? Math.min(1, received / offer.bytes) : 0
  const behind = !!offer && olderThan(bootstrap?.desktopVersion, offer.minimumDesktop)
  return (
    <Screen
      title="Updates"
      testID="Screen.47"
      onBack={() => nav.goBack()}
      footer={
        action ? (
          <Button
            label={action.label}
            icon={action.icon}
            kind={action.quiet ? "secondary" : "primary"}
            busy={action.busy}
            onPress={() => void action.run()}
            testID="Updates.action"
          />
        ) : undefined
      }
    >
      <View style={styles.head}>
        <Wash />
        <UpdateRing
          step={step}
          part={part}
          current={updates.supported && !offer && !!checkedAt && step === "idle"}
        />
        <Animated.View
          key={step === "verifying" ? "verifying" : `${step}:${offer?.version}`}
          entering={appear(reduced)}
          style={styles.words}
          accessibilityLiveRegion={moving ? "none" : "polite"}
        >
          <Txt as="title" center accessibilityRole="header" testID="Updates.title">
            {title}
          </Txt>
          <Txt tone="muted" center>
            {detail}
          </Txt>
        </Animated.View>
      </View>
      {problem ? <Banner tone="danger" {...problemCopy(problem)} testID="Updates.problem" /> : null}
      {behind && offer ? (
        <Banner
          tone="attention"
          title="Update your computer first"
          detail={`This version needs VibeGrid ${offer.minimumDesktop} there. Yours is ${bootstrap?.desktopVersion}.`}
        />
      ) : null}
      {old && !offer ? (
        <Banner
          tone="attention"
          title="This app and your computer do not match"
          detail="Update the older one. Your pairing and drafts stay."
        />
      ) : null}
      {offer?.notes.length ? (
        <Section title={`New in ${offer.version}`}>
          <View style={styles.pad}>
            {offer.notes.map(note => (
              <Txt key={note}>{`• ${note}`}</Txt>
            ))}
          </View>
        </Section>
      ) : null}
      {updates.supported ? (
        <Section>
          <ToggleRow
            title="Check automatically"
            detail="Once a day, while you use the app"
            value={automatic}
            onChange={next => updates.memory.set({ automatic: next })}
          />
          {offer && !moving ? (
            <Row icon={RefreshCw} title="Check again" onPress={() => void updates.check()} />
          ) : null}
        </Section>
      ) : null}
      <Section title="Installed">
        <Row
          icon={Smartphone}
          title={`This app · ${versionLabel(build)}`}
          detail={`Build ${build.versionCode}, ${build.flavor}`}
        />
        {session ? (
          <Row
            icon={Laptop}
            title={session.host.name}
            detail={
              old
                ? "Needs a different version"
                : bootstrap
                ? `Works with this app (protocol ${PROTOCOL})`
                : "Not checked while disconnected"
            }
          />
        ) : null}
        <Row icon={Sparkles} title="What’s new" chevron onPress={() => nav.navigate("WhatsNew")} />
      </Section>
      <Section footer="The same certificate is on the download page.">
        <View style={styles.pad}>
          <Detail label="Signing certificate (SHA-256)" value={build.fingerprint || "Unavailable"} code />
        </View>
        {updates.supported ? (
          <Row
            icon={ExternalLink}
            title="Open the download page"
            onPress={() => void open(LINKS.download, "Open the download page?")}
          />
        ) : null}
      </Section>
      {RELEASES.map(release => (
        <Section key={release.version} title={`Version ${release.version}`}>
          <View style={styles.pad}>
            {release.points.map(point => (
              <Txt key={point.text}>{`• ${point.text}`}</Txt>
            ))}
          </View>
        </Section>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: {
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: size.page,
    paddingVertical: space.xxl,
    overflow: "hidden",
  },
  words: { maxWidth: 320, gap: space.xs },
  pad: { paddingHorizontal: size.gutter, paddingVertical: size.gutter, gap: space.md },
})
