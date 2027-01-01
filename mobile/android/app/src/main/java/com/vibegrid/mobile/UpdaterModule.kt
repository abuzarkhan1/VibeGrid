package com.vibegrid.mobile

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vibegrid.mobile.specs.NativeUpdaterSpec
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class UpdaterModule(private val context: ReactApplicationContext) : NativeUpdaterSpec(context) {
  private val worker = Executors.newSingleThreadExecutor()
  private val folder = File(context.cacheDir, FOLDER)
  private val download by lazy {
    val client =
      Network.client()
        .newBuilder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(0, TimeUnit.SECONDS)
        .build()
    Download(client, folder)
  }

  override fun initialize() {
    super.initialize()
    UpdateReceiver.listen { status, confirm -> heard(status, confirm) }
  }

  override fun invalidate() {
    UpdateReceiver.listen(null)
    download.stop()
    worker.shutdownNow()
    super.invalidate()
  }

  private fun work(promise: Promise, job: () -> Any?) =
    worker.execute {
      try {
        promise.resolve(job())
      } catch (error: UpdateError) {
        promise.reject(error.code, error.code)
      } catch (error: Exception) {
        promise.reject("failed", error.javaClass.simpleName)
      }
    }

  override fun download(
    url: String,
    sha256: String,
    bytes: Double,
    versionCode: Double,
    promise: Promise,
  ) {
    download.begin()
    work(promise) {
      if (!Download.acceptable(url)) throw UpdateError("other")
      val file = download.run(url, sha256, bytes.toLong()) { emitOnProgress(it.toDouble()) }
      Package.check(context, file, versionCode.toLong())?.let {
        file.delete()
        throw UpdateError(it)
      }
      null
    }
  }

  override fun stop() = download.stop()

  override fun ready(sha256: String, bytes: Double, promise: Promise) =
    promise.resolve(download.target(sha256).length() == bytes.toLong())

  override fun clear(promise: Promise) {
    download.stop()
    work(promise) {
      folder.deleteRecursively()
      null
    }
  }

  override fun canInstall(promise: Promise) =
    promise.resolve(context.packageManager.canRequestPackageInstalls())

  override fun allow(promise: Promise) {
    val intent =
      Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.fromParts("package", context.packageName, null),
      )
    try {
      context.currentActivity?.startActivity(intent) ?: throw UpdateError("hidden")
      promise.resolve(null)
    } catch (error: ActivityNotFoundException) {
      promise.reject("blocked", "blocked")
    } catch (error: UpdateError) {
      promise.reject(error.code, error.code)
    }
  }

  override fun install(sha256: String, versionCode: Double, promise: Promise) =
    work(promise) {
      val file = download.target(sha256)
      if (!file.exists()) throw UpdateError("missing")
      Package.check(context, file, versionCode.toLong())?.let {
        file.delete()
        throw UpdateError(it)
      }
      commit(file, sha256)
      null
    }

  private fun commit(file: File, sha256: String) {
    val installer = context.packageManager.packageInstaller
    installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
    val params =
      PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
        setAppPackageName(context.packageName)
        setSize(file.length())
        setInstallReason(PackageManager.INSTALL_REASON_USER)
      }
    val id =
      try {
        installer.createSession(params)
      } catch (error: IOException) {
        throw UpdateError("space")
      }
    try {
      installer.openSession(id).use { session ->
        val hash = MessageDigest.getInstance("SHA-256")
        session.openWrite("base.apk", 0, file.length()).use { output ->
          file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              hash.update(buffer, 0, count)
              output.write(buffer, 0, count)
            }
          }
          session.fsync(output)
        }
        if (Download.hex(hash) != sha256) {
          file.delete()
          throw UpdateError("damaged")
        }
        session.commit(outcome(id).intentSender)
      }
    } catch (error: Exception) {
      runCatching { installer.abandonSession(id) }
      throw error
    }
  }

  private fun outcome(id: Int): PendingIntent {
    val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
    return PendingIntent.getBroadcast(
      context,
      id,
      Intent(context, UpdateReceiver::class.java).setAction(UpdateReceiver.OUTCOME),
      PendingIntent.FLAG_UPDATE_CURRENT or mutable,
    )
  }

  private fun heard(status: Int, confirm: Intent?) {
    if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
      emitOnOutcome(UpdateReceiver.name(status))
      return
    }
    val activity = context.currentActivity
    if (activity == null || confirm == null) {
      emitOnOutcome("cancelled")
      return
    }
    runCatching { activity.startActivity(confirm) }.onFailure { emitOnOutcome("blocked") }
  }

  companion object {
    const val FOLDER = "updates"
  }
}
