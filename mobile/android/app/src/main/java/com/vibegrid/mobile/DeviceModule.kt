package com.vibegrid.mobile

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.PowerManager
import android.view.HapticFeedbackConstants
import androidx.core.content.ContextCompat
import androidx.core.util.Consumer
import androidx.core.view.WindowCompat
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.vibegrid.mobile.specs.NativeDeviceSpec
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import javax.net.ssl.SSLException
import javax.net.ssl.SSLParameters
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

class DeviceModule(private val context: ReactApplicationContext) :
  NativeDeviceSpec(context), LifecycleEventListener, ComponentCallbacks2 {
  private val worker = Executors.newCachedThreadPool()
  private val connectivity =
    context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
  private val windows by lazy { WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(context)) }
  private var last = ""
  private var folding = false

  private val networks =
    object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = changed()

      override fun onLost(network: Network) = changed()
    }

  private val layouts = Consumer<WindowLayoutInfo> { emitOnHinge(hinge(it)) }

  override fun initialize() {
    super.initialize()
    context.addLifecycleEventListener(this)
    context.applicationContext.registerComponentCallbacks(this)
    connectivity.registerDefaultNetworkCallback(networks)
    Shortcuts.listen { emitOnShortcut(it) }
  }

  override fun invalidate() {
    Shortcuts.listen(null)
    onHostPause()
    context.removeLifecycleEventListener(this)
    context.applicationContext.unregisterComponentCallbacks(this)
    runCatching { connectivity.unregisterNetworkCallback(networks) }
    worker.shutdownNow()
    super.invalidate()
  }

  override fun getTypedExportedConstants(): Map<String, Any> =
    mapOf(
      "flavor" to BuildConfig.FLAVOR,
      "applicationId" to BuildConfig.APPLICATION_ID,
      "versionName" to BuildConfig.VERSION_NAME.substringBefore("-fixture").substringBefore("-beta"),
      "versionCode" to BuildConfig.VERSION_CODE,
      "sdk" to Build.VERSION.SDK_INT,
      "model" to (Build.MODEL ?: ""),
      "fingerprint" to fingerprint(),
      "scenario" to if (BuildConfig.FLAVOR == "fixture") Entry.scenario else "",
    )

  private fun fingerprint(): String =
    runCatching {
        val signers =
          context.packageManager
            .getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            .signingInfo
            ?.apkContentsSigners
            .orEmpty()
        MessageDigest.getInstance("SHA-256")
          .digest(signers.first().toByteArray())
          .joinToString(":") { "%02X".format(it) }
      }
      .getOrDefault("")

  override fun uuid(): String = UUID.randomUUID().toString()

  private fun state(): WritableMap {
    val active = connectivity.activeNetwork
    val capabilities = connectivity.getNetworkCapabilities(active)
    return Arguments.createMap().apply {
      putBoolean(
        "online",
        capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true,
      )
      putBoolean("metered", connectivity.isActiveNetworkMetered)
      putBoolean("vpn", capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true)
      putString("id", active?.networkHandle?.toString().orEmpty())
    }
  }

  @Synchronized
  private fun changed() {
    val next = state()
    val text = next.toString()
    if (text == last) return
    last = text
    emitOnNetwork(next)
  }

  override fun network(promise: Promise) = promise.resolve(state())

  override fun probe(host: String, port: Double, promise: Promise) =
    worker.execute {
      val result = Prober.check(host, port.toInt())
      promise.resolve(
        Arguments.createMap().apply {
          putBoolean("dns", result.dns)
          putBoolean("tcp", result.tcp)
          putBoolean("tls", result.tls)
          putString("detail", result.detail)
        }
      )
    }

  override fun tailscaleInstalled(promise: Promise) {
    promise.resolve(
      runCatching { context.packageManager.getPackageInfo("com.tailscale.ipn", 0) }.isSuccess
    )
  }

  override fun haptic(kind: String) {
    UiThreadUtil.runOnUiThread {
      val constant =
        when (kind) {
          "success" ->
            if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM
            else HapticFeedbackConstants.CONTEXT_CLICK
          "warning" ->
            if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT
            else HapticFeedbackConstants.LONG_PRESS
          else -> HapticFeedbackConstants.CLOCK_TICK
        }
      context.currentActivity?.window?.decorView?.performHapticFeedback(constant)
    }
  }

  override fun systemColors(promise: Promise) {
    if (Build.VERSION.SDK_INT < 31) {
      promise.resolve(null)
      return
    }
    val read = { id: Int -> "#%06X".format(ContextCompat.getColor(context, id) and 0xFFFFFF) }
    promise.resolve(
      Arguments.createMap().apply {
        putString("accent", read(android.R.color.system_accent1_600))
        putString("accentLight", read(android.R.color.system_accent1_200))
        putString("neutral", read(android.R.color.system_neutral1_700))
        putString("neutralLight", read(android.R.color.system_neutral1_100))
      }
    )
  }

  override fun powerSaver(promise: Promise) {
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    promise.resolve(power.isPowerSaveMode)
  }

  override fun setBars(light: Boolean) {
    UiThreadUtil.runOnUiThread {
      context.currentActivity?.window?.let { window ->
        WindowCompat.getInsetsController(window, window.decorView).run {
          isAppearanceLightStatusBars = light
          isAppearanceLightNavigationBars = light
        }
      }
    }
  }

  override fun holdKeys(on: Boolean) {
    Shortcuts.held = on
  }

  override fun updateGlance(waiting: Double, syncedAt: Double) =
    Glance.save(context, waiting.toInt(), syncedAt.toLong())

  override fun clearGlance() = Glance.clear(context)

  override fun launchLink(promise: Promise) = promise.resolve(Entry.takeLink())

  private fun hinge(layout: WindowLayoutInfo): WritableMap {
    val fold = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
    val density = context.resources.displayMetrics.density.toDouble()
    return Arguments.createMap().apply {
      putDouble("left", (fold?.bounds?.left ?: 0) / density)
      putDouble("top", (fold?.bounds?.top ?: 0) / density)
      putDouble("right", (fold?.bounds?.right ?: 0) / density)
      putDouble("bottom", (fold?.bounds?.bottom ?: 0) / density)
      putBoolean("separating", fold?.isSeparating == true)
    }
  }

  override fun onHostResume() {
    changed()
    val activity = context.currentActivity ?: return
    if (folding) return
    folding = true
    windows.addWindowLayoutInfoListener(activity, ContextCompat.getMainExecutor(context), layouts)
  }

  override fun onHostPause() {
    if (folding) windows.removeWindowLayoutInfoListener(layouts)
    folding = false
  }

  override fun onHostDestroy() = Unit

  override fun onTrimMemory(level: Int) {
    if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) emitOnMemory("trim")
  }

  override fun onConfigurationChanged(next: Configuration) = Unit

  @Deprecated("Deprecated in Java") override fun onLowMemory() = emitOnMemory("low")
}

data class ProbeResult(val dns: Boolean, val tcp: Boolean, val tls: Boolean, val detail: String)

object Prober {
  private const val WAIT = 6000

  fun check(host: String, port: Int): ProbeResult {
    val address =
      try {
        InetAddress.getByName(host)
      } catch (error: UnknownHostException) {
        return ProbeResult(false, false, false, "dns")
      }
    val plain = Socket()
    try {
      plain.connect(InetSocketAddress(address, port), WAIT)
    } catch (error: Exception) {
      runCatching { plain.close() }
      return ProbeResult(true, false, false, "tcp")
    }
    return try {
      plain.soTimeout = WAIT
      val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
      (factory.createSocket(plain, host, port, true) as SSLSocket).use { socket ->
        socket.sslParameters =
          SSLParameters().apply { endpointIdentificationAlgorithm = "HTTPS" }
        socket.startHandshake()
      }
      ProbeResult(true, true, true, "")
    } catch (error: SSLException) {
      ProbeResult(true, true, false, "certificate")
    } catch (error: Exception) {
      ProbeResult(true, true, false, "tls")
    } finally {
      runCatching { plain.close() }
    }
  }
}
