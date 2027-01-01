import { useIsFocused } from "@react-navigation/native"
import { useQuery } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react-native"
import { useEffect, useState } from "react"
import { AppState, Image, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { time } from "../api/connectivity"
import { toBase64 } from "../api/encoding"
import { describe } from "../api/errors"
import { useGrant, usePorts, useRead, useSession, useShield } from "../app/context"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Banner, Choice, Empty, IconButton, Screen, Section, size, Skeleton, Txt, useLook } from "../ui"

export function Preview() {
  const { projectId } = useParams<"Preview">()
  const nav = useNav()
  const session = useSession()
  const { clock } = usePorts()
  const { theme } = useLook()
  const { width } = useWindowDimensions()
  const granted = useGrant(projectId, "preview")
  const focused = useIsFocused()
  const [awake, setAwake] = useState(true)
  const [chosen, setChosen] = useState<string | null>(null)
  const [ratio, setRatio] = useState(0.625)
  const list = useRead(
    "Previews",
    keys.project(session.host.hostId, projectId, "previews"),
    query("/preview", { project: projectId }),
    { enabled: granted },
  )
  const page = list.data?.previews.find(item => item.id === chosen) ?? list.data?.previews[0]
  const picture = useQuery({
    queryKey: keys.project(session.host.hostId, projectId, "preview", page?.id ?? "none"),
    enabled: granted && focused && awake && !!page,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const part = await session.client.bytes(`/preview/${encodeURIComponent(page?.id ?? "")}`, signal)
      return { uri: `data:image/png;base64,${toBase64(part.bytes)}`, at: clock.now() }
    },
  })
  useEffect(() => {
    const watch = AppState.addEventListener("change", state => setAwake(state === "active"))
    return () => watch.remove()
  }, [])
  useShield()
  const uri = picture.data?.uri
  useEffect(() => {
    if (uri)
      Image.getSize(
        uri,
        (wide, high) => wide && setRatio(high / wide),
        () => undefined,
      )
  }, [uri])
  return (
    <Screen
      title="Preview"
      subtitle={page?.origin}
      testID="Screen.23"
      onBack={() => nav.goBack()}
      banner={<ConnectionStrip />}
      trailing={
        page ? (
          <IconButton
            icon={RefreshCw}
            label="Take a new picture"
            busy={picture.isFetching}
            onPress={() => void picture.refetch()}
          />
        ) : undefined
      }
    >
      {!granted ? (
        <Empty title="Previews are off here" detail="Allow them on your computer." />
      ) : (
        <Loaded query={list}>
          {data =>
            !page ? (
              <Empty
                title="No page is shared"
                detail="Open one in the VibeGrid browser, then share it in Settings, Mobile."
              />
            ) : (
              <>
                {data.previews.length > 1 ? (
                  <Section title="Pages">
                    <Choice
                      label="Page"
                      value={page.id}
                      options={data.previews.map(item => ({ value: item.id, label: item.origin }))}
                      onChange={setChosen}
                    />
                  </Section>
                ) : null}
                <Banner
                  title="Picture only"
                  detail={`Links do not work here.${
                    picture.data ? ` Taken at ${time(picture.data.at)}.` : ""
                  }`}
                />
                {picture.isError ? (
                  <Banner
                    tone="danger"
                    title={describe(picture.error)}
                    action="Retry"
                    onAction={() => void picture.refetch()}
                  />
                ) : uri ? (
                  <ScrollView horizontal maximumZoomScale={4}>
                    <Image
                      source={{ uri }}
                      accessibilityLabel={`Picture of ${page.origin}`}
                      style={{
                        width: Math.min(width, size.wide),
                        height: Math.min(width, size.wide) * ratio,
                        backgroundColor: theme.surface,
                      }}
                      resizeMode="contain"
                    />
                  </ScrollView>
                ) : (
                  <Skeleton rows={4} />
                )}
                <View style={styles.pad}>
                  <Txt as="caption" tone="muted">
                    Cookies and sign-ins stay on your computer.
                  </Txt>
                </View>
              </>
            )
          }
        </Loaded>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({ pad: { padding: size.gutter } })
