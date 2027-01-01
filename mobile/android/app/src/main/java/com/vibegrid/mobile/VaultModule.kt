package com.vibegrid.mobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vibegrid.mobile.specs.NativeVaultSpec
import java.io.File
import java.security.KeyStore
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class VaultModule(context: ReactApplicationContext) : NativeVaultSpec(context) {
  private val worker = Executors.newSingleThreadExecutor()
  private val files by lazy { VaultFiles(File(context.noBackupFilesDir, "vault"), ::key) }

  private fun key(): SecretKey {
    val store = KeyStore.getInstance(STORE).apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let {
      return it
    }
    val spec =
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
      init(spec)
      generateKey()
    }
  }

  private fun run(promise: Promise, work: () -> Any?) =
    worker.execute {
      try {
        promise.resolve(work())
      } catch (error: Exception) {
        promise.reject("vault_failed", "The saved data could not be used")
      }
    }

  override fun read(name: String, promise: Promise) = run(promise) { files.read(name) }

  override fun write(name: String, value: String, promise: Promise) =
    run(promise) {
      files.write(name, value)
      null
    }

  override fun remove(name: String, promise: Promise) =
    run(promise) {
      files.remove(name)
      null
    }

  override fun names(prefix: String, promise: Promise) =
    run(promise) { Arguments.createArray().apply { files.names(prefix).forEach(::pushString) } }

  override fun size(prefix: String, promise: Promise) =
    run(promise) { files.size(prefix).toDouble() }

  override fun invalidate() {
    worker.shutdown()
    super.invalidate()
  }

  companion object {
    private const val STORE = "AndroidKeyStore"
    private const val ALIAS = "vibegrid.vault"
  }
}

class VaultFiles(private val folder: File, private val key: () -> SecretKey) {
  private val encoder = java.util.Base64.getUrlEncoder().withoutPadding()
  private val decoder = java.util.Base64.getUrlDecoder()

  private fun file(name: String): AtomicFile {
    require(name.isNotEmpty() && name.length <= 160)
    return AtomicFile(File(folder, encoder.encodeToString(name.toByteArray())))
  }

  fun read(name: String): String? {
    val file = file(name)
    if (!file.baseFile.exists()) return null
    val sealed = file.readFully()
    require(sealed.size > IV)
    return Cipher.getInstance(MODE).run {
      init(Cipher.DECRYPT_MODE, key(), javax.crypto.spec.GCMParameterSpec(128, sealed, 0, IV))
      updateAAD(name.toByteArray())
      String(doFinal(sealed, IV, sealed.size - IV), Charsets.UTF_8)
    }
  }

  fun write(name: String, value: String) {
    folder.mkdirs()
    val cipher = Cipher.getInstance(MODE).apply { init(Cipher.ENCRYPT_MODE, key()) }
    cipher.updateAAD(name.toByteArray())
    val sealed = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    val file = file(name)
    val stream = file.startWrite()
    try {
      stream.write(cipher.iv)
      stream.write(sealed)
      file.finishWrite(stream)
    } catch (error: Exception) {
      file.failWrite(stream)
      throw error
    }
  }

  fun remove(name: String) = file(name).delete()

  fun names(prefix: String): List<String> =
    folder.list().orEmpty().mapNotNull { entry ->
      runCatching { String(decoder.decode(entry)) }.getOrNull()?.takeIf { it.startsWith(prefix) }
    }

  fun size(prefix: String): Long = names(prefix).sumOf { file(it).baseFile.length() }

  companion object {
    private const val MODE = "AES/GCM/NoPadding"
    private const val IV = 12
  }
}
