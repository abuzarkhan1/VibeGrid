package com.vibegrid.mobile

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.swmansion.rnscreens.fragment.restoration.RNScreensFragmentFactory

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "VibeGrid"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName)

  override fun onCreate(savedInstanceState: Bundle?) {
    supportFragmentManager.fragmentFactory = RNScreensFragmentFactory()
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
    Entry.take(this, intent, savedInstanceState != null)
    super.onCreate(savedInstanceState)
  }

  override fun onNewIntent(intent: Intent) {
    Entry.take(this, intent, false)
    super.onNewIntent(intent)
  }

  override fun onPause() {
    if (Build.VERSION.SDK_INT < 33) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    Shield.apply(this)
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_ESCAPE && !Shortcuts.held) {
      if (event.action == KeyEvent.ACTION_UP) onBackPressedDispatcher.onBackPressed()
      return true
    }
    if (event.action == KeyEvent.ACTION_DOWN && event.isCtrlPressed && event.repeatCount == 0) {
      val name =
        when (event.keyCode) {
          KeyEvent.KEYCODE_K -> "search"
          KeyEvent.KEYCODE_N -> "new"
          else -> null
        }
      if (name != null && Shortcuts.send(name)) return true
    }
    return super.dispatchKeyEvent(event)
  }
}
