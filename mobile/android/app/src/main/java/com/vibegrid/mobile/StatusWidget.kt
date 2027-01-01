package com.vibegrid.mobile

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import android.widget.RemoteViews

class StatusWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) =
    manager.updateAppWidget(ids, draw(context))

  companion object {
    fun refresh(context: Context) {
      val name = ComponentName(context, StatusWidget::class.java)
      val manager = AppWidgetManager.getInstance(context) ?: return
      if (manager.getAppWidgetIds(name).isNotEmpty()) manager.updateAppWidget(name, draw(context))
    }

    private fun draw(context: Context): RemoteViews {
      val state = Glance.read(context)
      val title =
        when {
          state == null -> context.getString(R.string.widget_empty)
          state.first == 0 -> context.getString(R.string.widget_none)
          else ->
            context.resources.getQuantityString(R.plurals.widget_waiting, state.first, state.first)
        }
      val detail =
        state?.let {
          val time =
            DateUtils.formatDateTime(
              context,
              it.second,
              DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_ALL,
            )
          context.getString(R.string.widget_synced, time)
        }
      val open =
        PendingIntent.getActivity(
          context,
          1,
          Intent(Intent.ACTION_VIEW, Entry.link("inbox"), context, MainActivity::class.java),
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
      return RemoteViews(context.packageName, R.layout.status_widget).apply {
        setTextViewText(R.id.widget_title, title)
        setTextViewText(R.id.widget_detail, detail.orEmpty())
        setOnClickPendingIntent(R.id.widget, open)
      }
    }
  }
}
