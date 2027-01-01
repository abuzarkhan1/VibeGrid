package com.vibegrid.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import androidx.core.content.IntentCompat
import java.io.File

class UpdateReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_MY_PACKAGE_REPLACED -> {
        File(context.cacheDir, UpdaterModule.FOLDER).deleteRecursively()
        AlertsModule.updated(context)
      }
      OUTCOME -> {
        val status =
          intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
        listener?.invoke(status, confirm)
      }
    }
  }

  companion object {
    const val OUTCOME = "com.vibegrid.mobile.UPDATE_OUTCOME"
    @Volatile private var listener: ((Int, Intent?) -> Unit)? = null

    fun listen(fn: ((Int, Intent?) -> Unit)?) {
      listener = fn
    }

    fun name(status: Int) =
      when (status) {
        PackageInstaller.STATUS_SUCCESS -> "done"
        PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
        PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
        PackageInstaller.STATUS_FAILURE_CONFLICT -> "signature"
        PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "incompatible"
        PackageInstaller.STATUS_FAILURE_INVALID -> "damaged"
        PackageInstaller.STATUS_FAILURE_STORAGE -> "space"
        else -> "failed"
      }
  }
}
