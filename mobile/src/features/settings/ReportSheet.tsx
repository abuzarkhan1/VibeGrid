import { Copy, Share2 } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import { usePorts } from "../../app/context"
import { Button, Sheet, size, space, Txt, useOverlays } from "../../ui"
import { useCopy } from "../chat/useCopy"

export function ReportSheet({ text, onClose }: { text: string | null; onClose: () => void }) {
  const { picker } = usePorts()
  const { toast } = useOverlays()
  const copy = useCopy()
  return (
    <Sheet
      open={!!text}
      onClose={onClose}
      title="Problem report"
      footer={
        <>
          <Button
            label="Share"
            icon={Share2}
            kind="primary"
            onPress={() =>
              void picker
                .share("vibegrid-report.json", "application/json", text ?? "")
                .catch(() => toast("Nothing on this phone can receive it."))
            }
          />
          <Button label="Copy" icon={Copy} onPress={() => void copy(text ?? "")} />
        </>
      }
    >
      <View style={styles.body}>
        <Txt tone="muted">
          This is everything in the report. It has versions, check results and error codes, and no names,
          addresses, messages or files. Nothing is sent until you share it.
        </Txt>
        <Txt as="code" selectable>
          {text}
        </Txt>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({ body: { paddingHorizontal: size.page, gap: space.md } })
