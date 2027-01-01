package com.vibegrid.mobile

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vibegrid.mobile.specs.NativeDeviceKeySpec
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.concurrent.Executors

class DeviceKeyModule(context: ReactApplicationContext) : NativeDeviceKeySpec(context) {
  private val worker = Executors.newSingleThreadExecutor()
  private val store by lazy { KeyStore.getInstance(STORE).apply { load(null) } }

  private fun generate(alias: String, strongBox: Boolean): ECPublicKey {
    val spec =
      KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setIsStrongBoxBacked(strongBox)
        .build()
    return KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE)
      .apply { initialize(spec) }
      .generateKeyPair()
      .public as ECPublicKey
  }

  private fun isHardware(alias: String): Boolean {
    val key = store.getKey(alias, null) as? PrivateKey ?: return false
    val info = KeyFactory.getInstance(key.algorithm, STORE).getKeySpec(key, KeyInfo::class.java)
    return if (Build.VERSION.SDK_INT >= 31)
      info.securityLevel != KeyProperties.SECURITY_LEVEL_SOFTWARE
    else @Suppress("DEPRECATION") info.isInsideSecureHardware
  }

  private fun run(promise: Promise, work: () -> Any?) =
    worker.execute {
      try {
        promise.resolve(work())
      } catch (error: KeyPermanentlyInvalidatedException) {
        promise.reject("key_invalid", "The key is no longer valid")
      } catch (error: Exception) {
        promise.reject("key_failed", "The key could not be used")
      }
    }

  override fun create(alias: String, promise: Promise) =
    run(promise) {
      val key =
        try {
          generate(alias, true)
        } catch (error: StrongBoxUnavailableException) {
          generate(alias, false)
        }
      Arguments.createMap().apply {
        putString("x", coordinate(key.w.affineX))
        putString("y", coordinate(key.w.affineY))
        putBoolean("hardware", isHardware(alias))
      }
    }

  override fun sign(alias: String, message: String, promise: Promise) =
    run(promise) {
      val key = store.getKey(alias, null) as? PrivateKey ?: error("missing")
      val signature =
        Signature.getInstance("SHA256withECDSA").run {
          initSign(key)
          update(message.toByteArray(Charsets.UTF_8))
          sign()
        }
      Base64.encodeToString(signature, FLAGS)
    }

  override fun exists(alias: String, promise: Promise) = run(promise) { store.containsAlias(alias) }

  override fun remove(alias: String, promise: Promise) =
    run(promise) {
      if (store.containsAlias(alias)) store.deleteEntry(alias)
      null
    }

  override fun invalidate() {
    worker.shutdown()
    super.invalidate()
  }

  companion object {
    private const val STORE = "AndroidKeyStore"
    private const val FLAGS = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP

    fun fixed(value: BigInteger): ByteArray {
      val raw = value.toByteArray()
      val out = ByteArray(32)
      val from = maxOf(0, raw.size - 32)
      raw.copyInto(out, 32 - (raw.size - from), from)
      return out
    }

    private fun coordinate(value: BigInteger) = Base64.encodeToString(fixed(value), FLAGS)
  }
}
