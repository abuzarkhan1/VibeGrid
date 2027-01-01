package com.vibegrid.mobile

import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.vibegrid.mobile.specs.NativeGuardSpec
import java.io.File
import java.util.UUID

class GuardModule(private val context: ReactApplicationContext) : NativeGuardSpec(context) {
  private val clipboard
    get() = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

  override fun support(promise: Promise) {
    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    val biometric =
      BiometricManager.from(context).canAuthenticate(BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS
    promise.resolve(
      Arguments.createMap().apply {
        putBoolean("secure", keyguard.isDeviceSecure)
        putBoolean("biometric", biometric)
      }
    )
  }

  override fun authenticate(title: String, reason: String, promise: Promise) {
    val activity = context.currentActivity as? FragmentActivity
    if (activity == null) {
      promise.resolve("unavailable")
      return
    }
    UiThreadUtil.runOnUiThread {
      val callback =
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
            promise.resolve("ok")

          override fun onAuthenticationError(code: Int, message: CharSequence) =
            promise.resolve(outcome(code))
        }
      try {
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
          .authenticate(
            BiometricPrompt.PromptInfo.Builder()
              .setTitle(title)
              .setSubtitle(reason)
              .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
              .build()
          )
      } catch (error: RuntimeException) {
        promise.resolve("unavailable")
      }
    }
  }

  override fun setProtected(on: Boolean) {
    UiThreadUtil.runOnUiThread { Shield.set(context.currentActivity, on) }
  }

  override fun integrity(promise: Promise) {
    val signs = Arguments.createArray()
    if (Build.TAGS?.contains("test-keys") == true) signs.pushString("The system is not an official build")
    if (ROOT.any { File(it).exists() }) signs.pushString("A tool that gives full access was found")
    promise.resolve(signs)
  }

  override fun copy(text: String, sensitive: Boolean, promise: Promise) {
    val id = UUID.randomUUID().toString()
    val clip = ClipData.newPlainText("VibeGrid", text)
    clip.description.extras =
      PersistableBundle().apply {
        putString(CLIP, id)
        putBoolean(
          if (Build.VERSION.SDK_INT >= 33) ClipDescription.EXTRA_IS_SENSITIVE
          else "android.content.extra.IS_SENSITIVE",
          sensitive,
        )
      }
    clipboard.setPrimaryClip(clip)
    promise.resolve(id)
  }

  override fun clearCopy(id: String, promise: Promise) {
    val own = clipboard.primaryClipDescription?.extras?.getString(CLIP) == id
    if (own) clipboard.clearPrimaryClip()
    promise.resolve(own)
  }

  override fun paste(promise: Promise) {
    val item = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)
    promise.resolve(item?.text?.toString().orEmpty())
  }

  companion object {
    private const val CLIP = "vibegrid.clip"
    private val ROOT =
      listOf("/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su", "/data/adb/magisk")

    fun outcome(code: Int) =
      when (code) {
        BiometricPrompt.ERROR_LOCKOUT,
        BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "locked_out"
        BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL,
        BiometricPrompt.ERROR_NO_BIOMETRICS,
        BiometricPrompt.ERROR_HW_NOT_PRESENT,
        BiometricPrompt.ERROR_HW_UNAVAILABLE -> "unavailable"
        else -> "cancelled"
      }
  }
}
