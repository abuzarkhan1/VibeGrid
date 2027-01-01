package com.vibegrid.mobile

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableArray
import com.vibegrid.mobile.specs.NativePickerSpec
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID
import java.util.concurrent.Executors

class PickerModule(private val context: ReactApplicationContext) :
  NativePickerSpec(context), ActivityEventListener {
  private val worker = Executors.newSingleThreadExecutor()
  private val picks = File(context.cacheDir, "picks")
  private val shares = File(context.cacheDir, "shares")
  private val photos = File(context.cacheDir, "camera")
  private var waiting: Pair<Int, (Int, Intent?) -> Unit>? = null
  private var turn = 0

  init {
    context.addActivityEventListener(this)
    Entry.listen { emitOnShared("shared") }
    worker.execute {
      photos.deleteRecursively()
      shares.listFiles().orEmpty().filter { old(it) }.forEach(File::delete)
      picks.listFiles().orEmpty().filter { old(it) }.forEach(File::delete)
    }
  }

  private fun old(file: File) = System.currentTimeMillis() - file.lastModified() > KEEP

  private fun open(intent: Intent, promise: Promise, done: (Int, Intent?) -> Unit) {
    val activity = context.currentActivity
    if (activity == null || waiting != null) {
      promise.reject("picker_busy", "Another picker is open")
      return
    }
    turn += 1
    val code = FIRST + turn % 100
    waiting = Pair(code, done)
    try {
      activity.startActivityForResult(intent, code)
    } catch (error: ActivityNotFoundException) {
      waiting = null
      promise.reject("picker_missing", "No app can do this")
    } catch (error: SecurityException) {
      waiting = null
      promise.reject("picker_denied", "Android did not allow this")
    }
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    val (code, done) = waiting ?: return
    if (code != requestCode) return
    waiting = null
    done(resultCode, data)
  }

  override fun onNewIntent(intent: Intent) = Unit

  private fun collect(uris: List<Uri>, promise: Promise) =
    worker.execute {
      try {
        promise.resolve(copyAll(uris))
      } catch (error: TooLarge) {
        promise.reject("too_large", "The file is too large")
      } catch (error: Exception) {
        promise.reject("picker_failed", "The file could not be read")
      }
    }

  private fun copyAll(uris: List<Uri>): WritableArray =
    Arguments.createArray().apply { uris.forEach { pushMap(copy(it)) } }

  private fun copy(uri: Uri) = Arguments.createMap().apply {
    val resolver = context.contentResolver
    var name = "file"
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) name = it.getString(0) ?: name
    }
    var mime = resolver.getType(uri) ?: "application/octet-stream"
    val id = UUID.randomUUID().toString()
    picks.mkdirs()
    val target = File(picks, id)
    try {
      resolver.openInputStream(uri).use { input ->
        requireNotNull(input)
        target.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          var total = 0L
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > LIMIT) throw TooLarge()
            output.write(buffer, 0, count)
          }
        }
      }
    } catch (error: Exception) {
      target.delete()
      throw error
    }
    if (mime in PICTURES) {
      val next = cleanPicture(target, mime)
      if (next != mime) name = "${name.substringBeforeLast('.')}.${next.substringAfter('/')}"
      mime = next
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    if (mime.startsWith("image/")) BitmapFactory.decodeFile(target.path, bounds)
    putString("id", id)
    putString("name", cleanName(name))
    putString("mimeType", mime)
    putDouble("size", target.length().toDouble())
    putInt("width", maxOf(0, bounds.outWidth))
    putInt("height", maxOf(0, bounds.outHeight))
    putString("thumbnail", if (bounds.outWidth > 0) thumbnail(target, bounds) else "")
  }

  private fun cleanPicture(file: File, mime: String): String {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0) {
      file.delete()
      throw IllegalArgumentException("picture")
    }
    val options =
      BitmapFactory.Options().apply {
        inSampleSize = sample(bounds.outWidth, bounds.outHeight, SIDE)
      }
    val decoded = requireNotNull(BitmapFactory.decodeFile(file.path, options))
    val scale = minOf(1f, SIDE.toFloat() / maxOf(decoded.width, decoded.height))
    val turn = ExifInterface(file).rotationDegrees.toFloat()
    val matrix =
      Matrix().apply {
        postScale(scale, scale)
        postRotate(turn)
      }
    val clean = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    val lossless = mime == "image/png" || clean.hasAlpha()
    file.outputStream().use {
      if (lossless) clean.compress(Bitmap.CompressFormat.PNG, 100, it)
      else clean.compress(Bitmap.CompressFormat.JPEG, 88, it)
    }
    return if (lossless) "image/png" else "image/jpeg"
  }

  private fun thumbnail(file: File, bounds: BitmapFactory.Options): String =
    runCatching {
        val options =
          BitmapFactory.Options().apply {
            inSampleSize = sample(bounds.outWidth, bounds.outHeight, THUMB)
          }
        val decoded = BitmapFactory.decodeFile(file.path, options) ?: return ""
        val scale = THUMB.toFloat() / maxOf(decoded.width, decoded.height)
        val turned =
          Matrix().apply {
            postScale(minOf(1f, scale), minOf(1f, scale))
            postRotate(ExifInterface(file).rotationDegrees.toFloat())
          }
        val small = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, turned, true)
        ByteArrayOutputStream().use {
          small.compress(Bitmap.CompressFormat.JPEG, 70, it)
          Base64.encodeToString(it.toByteArray(), Base64.NO_WRAP)
        }
      }
      .getOrDefault("")

  override fun photos(limit: Double, promise: Promise) {
    val request =
      PickVisualMediaRequest.Builder().setMediaType(PickVisualMedia.ImageOnly).build()
    val count = limit.toInt()
    val intent =
      if (count > 1) PickMultipleVisualMedia(count).createIntent(context, request)
      else PickVisualMedia().createIntent(context, request)
    open(intent, promise) { code, data -> chosen(code, data, count, promise) }
  }

  override fun files(limit: Double, promise: Promise) {
    val intent =
      Intent(Intent.ACTION_OPEN_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType("*/*")
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, limit > 1)
    open(intent, promise) { code, data -> chosen(code, data, limit.toInt(), promise) }
  }

  private fun chosen(code: Int, data: Intent?, limit: Int, promise: Promise) {
    val clip = data?.clipData
    val uris =
      when {
        code != Activity.RESULT_OK -> emptyList()
        clip != null -> (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        else -> listOfNotNull(data?.data)
      }
    collect(uris.distinct().take(maxOf(1, limit)), promise)
  }

  private fun provided(file: File) =
    FileProvider.getUriForFile(context, "${context.packageName}.files", file)

  override fun camera(promise: Promise) {
    photos.mkdirs()
    val file = File(photos, "Photo ${SystemClock.elapsedRealtime()}.jpg")
    val uri = provided(file)
    val intent =
      Intent(MediaStore.ACTION_IMAGE_CAPTURE)
        .putExtra(MediaStore.EXTRA_OUTPUT, uri)
        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    open(intent, promise) { code, _ ->
      worker.execute {
        try {
          val taken = code == Activity.RESULT_OK && file.length() > 0
          promise.resolve(copyAll(if (taken) listOf(uri) else emptyList()))
        } catch (error: Exception) {
          promise.reject("picker_failed", "The photo could not be read")
        } finally {
          file.delete()
        }
      }
    }
  }

  private fun pick(id: String): File {
    require(UUID_FORM.matches(id))
    return File(picks, id)
  }

  private fun run(promise: Promise, work: () -> Any?) =
    worker.execute {
      try {
        promise.resolve(work())
      } catch (error: Exception) {
        promise.reject("file_failed", "The file could not be used")
      }
    }

  override fun read(id: String, offset: Double, length: Double, promise: Promise) =
    run(promise) {
      RandomAccessFile(pick(id), "r").use {
        it.seek(offset.toLong())
        val size = minOf(length.toLong(), PART, it.length() - offset.toLong()).coerceAtLeast(0)
        val bytes = ByteArray(size.toInt())
        it.readFully(bytes)
        Base64.encodeToString(bytes, Base64.NO_WRAP)
      }
    }

  override fun release(id: String, promise: Promise) =
    run(promise) {
      pick(id).delete()
      null
    }

  override fun releaseAll(promise: Promise) =
    run(promise) {
      picks.deleteRecursively()
      shares.deleteRecursively()
      null
    }

  override fun size(promise: Promise) =
    run(promise) { picks.listFiles().orEmpty().sumOf(File::length).toDouble() }

  override fun takeShared(promise: Promise) {
    val shared = Entry.takeShared()
    if (shared == null) {
      promise.resolve(null)
      return
    }
    run(promise) {
      Arguments.createMap().apply {
        putString("text", shared.text)
        putArray("files", copyAll(shared.files))
      }
    }
  }

  override fun save(name: String, mimeType: String, text: String, promise: Promise) {
    val intent =
      Intent(Intent.ACTION_CREATE_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(mimeType)
        .putExtra(Intent.EXTRA_TITLE, cleanName(name))
    open(intent, promise) { code, data ->
      val uri = data?.data
      if (code != Activity.RESULT_OK || uri == null) promise.resolve(false)
      else
        run(promise) {
          context.contentResolver.openOutputStream(uri, "wt").use {
            requireNotNull(it).write(text.toByteArray())
          }
          true
        }
    }
  }

  override fun share(name: String, mimeType: String, text: String, promise: Promise) =
    run(promise) {
      val folder = File(shares, UUID.randomUUID().toString()).apply { mkdirs() }
      val file = File(folder, cleanName(name)).apply { writeText(text) }
      val uri = provided(file)
      val send =
        Intent(Intent.ACTION_SEND)
          .setType(mimeType)
          .putExtra(Intent.EXTRA_STREAM, uri)
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          .apply { clipData = ClipData.newRawUri(null, uri) }
      requireNotNull(context.currentActivity).startActivity(Intent.createChooser(send, null))
      true
    }

  override fun invalidate() {
    Entry.listen(null)
    context.removeActivityEventListener(this)
    worker.shutdown()
    super.invalidate()
  }

  private class TooLarge : Exception()

  companion object {
    private const val FIRST = 7100
    private const val LIMIT = 64L * 1024 * 1024
    private const val PART = 4L * 1024 * 1024
    private const val THUMB = 192
    private const val SIDE = 2048
    private val PICTURES = setOf("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif")
    private const val KEEP = 24L * 60 * 60 * 1000
    private val UUID_FORM = Regex("[0-9a-f-]{36}")

    fun cleanName(name: String): String =
      name
        .substringAfterLast('/')
        .substringAfterLast('\\')
        .filter { !it.isISOControl() && it !in "\"*:<>?|" }
        .trim('.', ' ')
        .takeLast(120)
        .ifEmpty { "file" }

    fun sample(width: Int, height: Int, wanted: Int): Int {
      var size = 1
      while (maxOf(width, height) / (size * 2) >= wanted) size *= 2
      return size
    }
  }
}
