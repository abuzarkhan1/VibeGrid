package com.vibegrid.mobile

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class VibeGridPackage : BaseReactPackage() {
  private val modules: Map<String, (ReactApplicationContext) -> NativeModule> =
    mapOf(
      "Alerts" to ::AlertsModule,
      "Device" to ::DeviceModule,
      "DeviceKey" to ::DeviceKeyModule,
      "Guard" to ::GuardModule,
      "Picker" to ::PickerModule,
      "Updater" to ::UpdaterModule,
      "Vault" to ::VaultModule,
      "Voice" to ::VoiceModule,
    )

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    modules[name]?.invoke(reactContext)

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    modules.keys.associateWith { name -> ReactModuleInfo(name, name, false, false, false, true) }
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(ScannerViewManager())
}
