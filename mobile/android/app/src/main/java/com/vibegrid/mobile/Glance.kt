package com.vibegrid.mobile

import android.content.Context

object Glance {
  private const val FILE = "glance"
  private const val WAITING = "waiting"
  private const val SYNCED = "synced"

  private fun store(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  fun save(context: Context, waiting: Int, syncedAt: Long) {
    val before = read(context)
    store(context).edit().putInt(WAITING, waiting).putLong(SYNCED, syncedAt).apply()
    if (before?.first != waiting || syncedAt - before.second >= 60_000) StatusWidget.refresh(context)
  }

  fun clear(context: Context) {
    store(context).edit().clear().apply()
    StatusWidget.refresh(context)
  }

  fun read(context: Context): Pair<Int, Long>? =
    store(context).run {
      if (contains(SYNCED)) Pair(getInt(WAITING, 0), getLong(SYNCED, 0)) else null
    }
}
