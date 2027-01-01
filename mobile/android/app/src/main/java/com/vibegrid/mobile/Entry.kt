package com.vibegrid.mobile

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat

data class SharedContent(val text: String, val files: List<Uri>)

object Entry {
  const val SCHEME = "vibegrid-mobile"
  private const val TEXT_LIMIT = 100_000
  private const val FILE_LIMIT = 10
  private var link: String? = null
  private var shared: SharedContent? = null
  private var onShared: (() -> Unit)? = null
  var scenario = ""
    private set

  fun listen(fn: (() -> Unit)?) {
    onShared = fn
  }

  fun link(id: String): Uri = Uri.parse("$SCHEME://open/$id")

  fun isOwnLink(uri: Uri?) =
    uri != null && uri.scheme == SCHEME && uri.host == "open" && uri.toString().length <= 1200

  fun acceptable(uri: Uri, ownAuthority: String) =
    uri.scheme == ContentResolver.SCHEME_CONTENT &&
      uri.authority?.substringAfterLast('@') != ownAuthority

  @Synchronized
  fun take(context: Context, intent: Intent?, restored: Boolean) {
    if (intent == null || restored) return
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    if (BuildConfig.FLAVOR == "fixture") scenario = intent.getStringExtra("scenario") ?: scenario
    when (intent.action) {
      Intent.ACTION_VIEW -> if (isOwnLink(intent.data)) link = intent.dataString
      Intent.ACTION_SEND,
      Intent.ACTION_SEND_MULTIPLE -> {
        val own = "${context.packageName}.files"
        val streams =
          if (intent.action == Intent.ACTION_SEND)
            listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
          else
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
              .orEmpty()
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty().take(TEXT_LIMIT)
        val files = streams.filter { acceptable(it, own) }.take(FILE_LIMIT)
        if (text.isNotEmpty() || files.isNotEmpty()) {
          shared = SharedContent(text, files)
          onShared?.invoke()
        }
      }
    }
  }

  @Synchronized fun takeLink(): String? = link.also { link = null }

  @Synchronized fun takeShared(): SharedContent? = shared.also { shared = null }
}
