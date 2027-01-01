package com.vibegrid.mobile

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request

class UpdateError(val code: String) : IOException(code)

class Download(private val client: OkHttpClient, private val folder: File) {
  @Volatile private var call: Call? = null
  @Volatile private var stopped = false

  fun target(sha256: String) = File(folder, "$sha256.apk")

  fun stop() {
    stopped = true
    call?.cancel()
  }

  fun begin() {
    stopped = false
  }

  fun run(url: String, sha256: String, total: Long, progress: (Long) -> Unit): File {
    if (!SHA.matches(sha256) || total !in 1..LIMIT) throw UpdateError("damaged")
    val done = target(sha256)
    val part = File(folder, "$sha256.part")
    folder.mkdirs()
    folder.listFiles().orEmpty().filter { it != done && it != part }.forEach(File::delete)
    if (done.length() == total && digest(done) == sha256) return done
    done.delete()
    if (part.length() > total) part.delete()
    if (folder.usableSpace < total * 2 - part.length()) throw UpdateError("space")
    if (part.length() < total) fetch(url, part, total, progress)
    progress(total)
    if (digest(part) != sha256) {
      part.delete()
      throw UpdateError("damaged")
    }
    if (stopped) throw UpdateError("stopped")
    if (!part.renameTo(done)) throw UpdateError("space")
    return done
  }

  private fun fetch(url: String, part: File, total: Long, progress: (Long) -> Unit) {
    val from = part.length()
    val request =
      Request.Builder()
        .url(url)
        .header("Accept-Encoding", "identity")
        .apply { if (from > 0) header("Range", "bytes=$from-") }
        .build()
    val next = client.newCall(request)
    call = next
    try {
      if (stopped) throw UpdateError("stopped")
      next.execute().use { response ->
        val resumed =
          response.code == 206 &&
            response.header("Content-Range")?.startsWith("bytes $from-") == true
        if (response.code == 416 || (response.code == 206 && !resumed)) part.delete()
        if (response.code == 404) throw UpdateError("gone")
        if (response.code != 200 && !resumed) throw UpdateError("network")
        write(response.body!!.byteStream(), part, if (resumed) from else 0, total, progress)
      }
    } catch (error: UpdateError) {
      throw error
    } catch (error: IOException) {
      throw UpdateError(
        when {
          stopped -> "stopped"
          folder.usableSpace < BUFFER -> "space"
          else -> "network"
        }
      )
    } finally {
      call = null
    }
  }

  private fun write(
    input: InputStream,
    part: File,
    from: Long,
    total: Long,
    progress: (Long) -> Unit,
  ) {
    var received = from
    var told = from
    FileOutputStream(part, from > 0).use { output ->
      val buffer = ByteArray(BUFFER)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        received += count
        if (received > total) break
        output.write(buffer, 0, count)
        if (received - told >= total / 100) {
          told = received
          progress(received)
        }
      }
      output.fd.sync()
    }
    if (received > total) {
      part.delete()
      throw UpdateError("damaged")
    }
    if (received < total) throw UpdateError("network")
  }

  companion object {
    private const val BUFFER = 64 * 1024
    const val LIMIT = 100L * 1024 * 1024
    private val SHA = Regex("[0-9a-f]{64}")

    fun digest(file: File): String {
      if (!file.exists()) return ""
      val hash = MessageDigest.getInstance("SHA-256")
      file.inputStream().use { input ->
        val buffer = ByteArray(BUFFER)
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          hash.update(buffer, 0, count)
        }
      }
      return hex(hash)
    }

    fun hex(hash: MessageDigest) = hash.digest().joinToString("") { "%02x".format(it) }

    fun acceptable(url: String) = url.startsWith("https://thevibegrid.com/updates/android/")
  }
}
