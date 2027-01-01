import { Maximize, Minus, Plus } from "lucide-react-native"
import { type ComponentRef, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { useGrant, usePorts } from "../app/context"
import { describe } from "../api/errors"
import { useResource } from "../features/chat/Thumbnail"
import { bytes } from "../features/files/text"
import { useNav, useParams } from "../navigation/routes"
import { Banner, IconButton, Screen, size, Skeleton, Txt, useLook } from "../ui"
import { startingPose, takeSource } from "../ui/expand"
import { duration } from "../ui/motion"

const MOST = 6

export function ImageViewer() {
  const { projectId, resourceId } = useParams<"ImageViewer">()
  const nav = useNav()
  const { theme, reduced } = useLook()
  const allowed = useGrant(projectId, "view")
  const image = useResource(projectId, resourceId, allowed)
  const { clock } = usePorts()
  const stage = useRef<ComponentRef<typeof View>>(null)
  const opened = useRef(false)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const zoom = useSharedValue(1)
  const start = useSharedValue(1)
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const fromX = useSharedValue(0)
  const fromY = useSharedValue(0)
  const wide = useSharedValue(0)
  const high = useSharedValue(0)
  const [level, setLevel] = useState(1)
  const time = reduced ? 0 : duration.standard

  const arrive = () => {
    if (opened.current) return
    opened.current = true
    const from = takeSource(clock.now())
    if (!from || reduced) return
    stage.current?.measureInWindow((left, top, width, height) => {
      if (!width || !height) return
      const pose = startingPose(from, { x: left, y: top, width, height })
      x.value = pose.x
      y.value = pose.y
      zoom.value = pose.scale
      x.value = withTiming(0, { duration: time })
      y.value = withTiming(0, { duration: time })
      zoom.value = withTiming(1, { duration: time })
    })
  }

  const set = (value: number) => {
    const next = Math.max(1, Math.min(MOST, value))
    zoom.value = withTiming(next, { duration: time })
    x.value = withTiming(next === 1 ? 0 : x.value, { duration: time })
    y.value = withTiming(next === 1 ? 0 : y.value, { duration: time })
    setLevel(next)
  }

  const pinch = Gesture.Pinch()
    .onStart(() => {
      start.value = zoom.value
    })
    .onUpdate(event => {
      zoom.value = Math.max(0.8, Math.min(MOST, start.value * event.scale))
    })
    .onEnd(() => {
      if (zoom.value < 1) {
        zoom.value = withTiming(1, { duration: time })
        x.value = withTiming(0, { duration: time })
        y.value = withTiming(0, { duration: time })
      }
    })
  const pan = Gesture.Pan()
    .averageTouches(true)
    .onStart(() => {
      fromX.value = x.value
      fromY.value = y.value
    })
    .onUpdate(event => {
      const roomX = (wide.value * (zoom.value - 1)) / 2
      const roomY = (high.value * (zoom.value - 1)) / 2
      x.value = Math.max(-roomX, Math.min(roomX, fromX.value + event.translationX))
      y.value = Math.max(-roomY, Math.min(roomY, fromY.value + event.translationY))
    })
  const tap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      const next = zoom.value > 1.1 ? 1 : 2.5
      zoom.value = withTiming(next, { duration: time })
      if (next === 1) {
        x.value = withTiming(0, { duration: time })
        y.value = withTiming(0, { duration: time })
      }
    })
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: zoom.value }],
  }))

  return (
    <Screen
      title="Image"
      subtitle={
        image.data
          ? `${image.data.type.replace("image/", "").toUpperCase()} · ${bytes(image.data.size)}`
          : undefined
      }
      testID="Screen.34"
      onBack={() => nav.goBack()}
      scroll={false}
      footer={
        <View style={styles.tools}>
          <IconButton icon={Minus} label="Zoom out" disabled={level <= 1} onPress={() => set(level - 1)} />
          <IconButton icon={Maximize} label="Fit to screen" onPress={() => set(1)} />
          <IconButton icon={Plus} label="Zoom in" disabled={level >= MOST} onPress={() => set(level + 1)} />
        </View>
      }
    >
      {!allowed ? (
        <Banner tone="attention" title="This phone can no longer see this project" />
      ) : image.isError ? (
        <Banner
          tone="danger"
          title={describe(image.error)}
          action="Retry"
          onAction={() => void image.refetch()}
        />
      ) : !image.data ? (
        <Skeleton rows={4} />
      ) : !image.data.uri ? (
        <Banner title="This kind of image can not be shown here" />
      ) : (
        <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, tap)}>
          <View
            ref={stage}
            style={[styles.stage, { backgroundColor: theme.canvas }]}
            onLayout={({ nativeEvent: { layout } }) => {
              setFrame({ width: layout.width, height: layout.height })
              wide.value = layout.width
              high.value = layout.height
              arrive()
            }}
          >
            <Animated.Image
              source={{ uri: image.data.uri }}
              accessibilityLabel="Attached image"
              resizeMode="contain"
              style={[frame, moved]}
            />
          </View>
        </GestureDetector>
      )}
      <Txt as="caption" tone="muted" center>
        Pinch or double tap to zoom.
      </Txt>
    </Screen>
  )
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: "hidden" },
  tools: {
    flexDirection: "row",
    justifyContent: "space-around",
    maxWidth: size.dialog,
    width: "100%",
    alignSelf: "center",
  },
})
