package com.vibegrid.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vibegrid.mobile.specs.NativeAlertsSpec

class AlertsModule(private val context: ReactApplicationContext) : NativeAlertsSpec(context) {
  private val manager = NotificationManagerCompat.from(context)

  private fun permitted() = permitted(context)

  override fun allowed(promise: Promise) = promise.resolve(permitted())

  @SuppressLint("MissingPermission")
  override fun show(
    channel: String,
    key: String,
    title: String,
    body: String,
    link: String,
    promise: Promise,
  ) {
    val uri = Uri.parse(link)
    if (channel !in CHANNELS || !Entry.isOwnLink(uri) || !permitted()) {
      promise.resolve(false)
      return
    }
    val open =
      PendingIntent.getActivity(
        context,
        key.hashCode(),
        Intent(Intent.ACTION_VIEW, uri, context, MainActivity::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    val base = {
      NotificationCompat.Builder(context, channel)
        .setSmallIcon(R.drawable.ic_notification)
        .setContentIntent(open)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
    }
    val action = context.getString(if (channel == "pending") R.string.alert_review else R.string.alert_open)
    val notification =
      base()
        .setContentTitle(title)
        .setContentText(body)
        .setCategory(
          if (channel == "failed") NotificationCompat.CATEGORY_ERROR
          else NotificationCompat.CATEGORY_STATUS
        )
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(
          base().setContentTitle(context.getString(R.string.alert_private)).build()
        )
        .addAction(0, action, open)
        .build()
    manager.notify(key, ID, notification)
    promise.resolve(true)
  }

  override fun cancel(key: String) = manager.cancel(key, ID)

  override fun cancelAll() = manager.cancelAll()

  companion object {
    private const val ID = 1
    private const val UPDATES = "updates"
    private val CHANNELS =
      mapOf(
        "pending" to Pair(R.string.channel_pending, NotificationManager.IMPORTANCE_HIGH),
        "completed" to Pair(R.string.channel_completed, NotificationManager.IMPORTANCE_DEFAULT),
        "failed" to Pair(R.string.channel_failed, NotificationManager.IMPORTANCE_DEFAULT),
        UPDATES to Pair(R.string.channel_updates, NotificationManager.IMPORTANCE_DEFAULT),
      )

    fun createChannels(context: Context) =
      context
        .getSystemService(NotificationManager::class.java)
        .createNotificationChannels(
          CHANNELS.map { (id, value) ->
            NotificationChannel(id, context.getString(value.first), value.second).apply {
              lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
            }
          }
        )

    private fun permitted(context: Context) =
      NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT < 33 ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED)

    @SuppressLint("MissingPermission")
    fun updated(context: Context) {
      if (!permitted(context)) return
      val open =
        PendingIntent.getActivity(
          context,
          UPDATES.hashCode(),
          Intent(Intent.ACTION_VIEW, Entry.link("home"), context, MainActivity::class.java),
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
      val version = BuildConfig.VERSION_NAME.substringBefore("-")
      NotificationManagerCompat.from(context)
        .notify(
          UPDATES,
          ID,
          NotificationCompat.Builder(context, UPDATES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(context.getString(R.string.updated_title, version))
            .setContentText(context.getString(R.string.updated_detail))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build(),
        )
    }
  }
}
