import { QrCode } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { groupCode, manualInvite, parseOrigin } from "../api/pairing"
import { useApp, useShield } from "../app/context"
import { useNav } from "../navigation/routes"
import { Button, Field, Screen, space, Trail, Txt } from "../ui"

export function ManualPair() {
  const nav = useNav()
  const app = useApp()
  const [host, setHost] = useState("")
  const [port, setPort] = useState("443")
  const [code, setCode] = useState("")
  const [tried, setTried] = useState(false)
  const result = manualInvite(host, port, code)

  useShield()

  const enterHost = (text: string) => {
    const pasted = parseOrigin(text)
    if (!pasted) return setHost(text)
    const [, name = "", number = "443"] = /^https:\/\/([^:]+)(?::(\d+))?$/.exec(pasted) ?? []
    setHost(name)
    setPort(number)
  }

  const connect = () => {
    setTried(true)
    if (!result.invite) return
    void app.pairing.start(result.invite)
    setCode("")
    nav.navigate("PairStatus")
  }

  const secret = { autoComplete: "off", importantForAutofill: "no", autoCorrect: false } as const
  return (
    <Screen
      title="Enter the code"
      onBack={nav.canGoBack() ? () => nav.goBack() : undefined}
      padded
      testID="Screen.04"
      footer={
        <>
          <Button label="Connect" kind="primary" onPress={connect} testID="ManualPair.connect" />
          <Button
            label="Scan the code instead"
            icon={QrCode}
            onPress={() => nav.popTo("Scan")}
            testID="ManualPair.scan"
          />
        </>
      }
    >
      <View style={styles.where}>
        <Trail steps={["Settings", "Mobile", "Pair a phone"]} />
        <Txt as="label" tone="muted">
          The address and code are both there.
        </Txt>
      </View>
      <View style={styles.pair}>
        <View style={styles.host}>
          <Field
            {...secret}
            label="Computer address"
            placeholder="computer.tailnet.ts.net"
            value={host}
            onChangeText={enterHost}
            autoCapitalize="none"
            keyboardType="url"
            maxLength={260}
            error={tried ? result.hostError : null}
            testID="ManualPair.host"
          />
        </View>
        <View style={styles.port}>
          <Field
            {...secret}
            label="Port"
            value={port}
            onChangeText={text => setPort(text.replace(/\D/g, "").slice(0, 5))}
            keyboardType="number-pad"
            error={tried ? result.portError : null}
            testID="ManualPair.port"
          />
        </View>
      </View>
      <Field
        {...secret}
        label="Code"
        placeholder="ABCDE FGHIJ"
        value={code}
        onChangeText={text => setCode(groupCode(text))}
        autoCapitalize="characters"
        code
        error={tried ? result.codeError : null}
        testID="ManualPair.code"
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  where: { gap: space.sm },
  pair: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  host: { flex: 1 },
  port: { width: 88 },
})
