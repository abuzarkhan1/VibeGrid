import type { ViewProps } from "react-native"
import ScannerView from "../../specs/ScannerViewNativeComponent"

export function Scanner({
  active,
  torch,
  onScanned,
  onTrouble,
  ...rest
}: ViewProps & {
  active: boolean
  torch: boolean
  onScanned: (value: string) => void
  onTrouble: (reason: string) => void
}) {
  return (
    <ScannerView
      {...rest}
      active={active}
      torch={torch}
      onScanned={event => onScanned(event.nativeEvent.value)}
      onTrouble={event => onTrouble(event.nativeEvent.reason)}
    />
  )
}
