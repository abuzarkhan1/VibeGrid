package com.vibegrid.mobile

object Shortcuts {
  private var listener: ((String) -> Unit)? = null
  @Volatile var held = false

  fun listen(fn: ((String) -> Unit)?) {
    listener = fn
  }

  fun send(name: String): Boolean {
    val target = listener ?: return false
    if (held) return false
    target(name)
    return true
  }
}
