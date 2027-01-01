package com.vibegrid.mobile

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

class ConnectionTile : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    val tile = qsTile ?: return
    tile.state = Tile.STATE_INACTIVE
    tile.label = getString(R.string.tile_name)
    tile.subtitle = getString(R.string.tile_detail)
    tile.updateTile()
  }

  override fun onClick() {
    super.onClick()
    unlockAndRun(::open)
  }

  @SuppressLint("StartActivityAndCollapseDeprecated")
  private fun open() {
    val intent =
      Intent(Intent.ACTION_VIEW, Entry.link("connection"), this, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (Build.VERSION.SDK_INT >= 34)
      startActivityAndCollapse(PendingIntent.getActivity(this, 2, intent, PendingIntent.FLAG_IMMUTABLE))
    else @Suppress("DEPRECATION") startActivityAndCollapse(intent)
  }
}
