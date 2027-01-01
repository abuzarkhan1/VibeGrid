import type { CodegenTypes, HostComponent, ViewProps } from "react-native"
import { codegenNativeComponent } from "react-native"

type Scanned = Readonly<{ value: string }>
type Trouble = Readonly<{ reason: string }>

export interface NativeProps extends ViewProps {
  active?: boolean
  torch?: boolean
  onScanned?: CodegenTypes.DirectEventHandler<Scanned>
  onTrouble?: CodegenTypes.DirectEventHandler<Trouble>
}

export default codegenNativeComponent<NativeProps>("ScannerView") as HostComponent<NativeProps>
