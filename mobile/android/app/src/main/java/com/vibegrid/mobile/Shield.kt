package com.vibegrid.mobile

import android.app.Activity
import android.view.WindowManager

object Shield {
  @Volatile private var on = true

  fun set(activity: Activity?, value: Boolean) {
    on = value
    activity?.let(::apply)
  }

  fun apply(activity: Activity) {
    if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }
}
