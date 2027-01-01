package com.vibegrid.mobile

import android.content.pm.PackageInstaller
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.Collections
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class UpdateTest {
  @get:Rule val folder = TemporaryFolder()

  private val body = ByteArray(300_000) { (it * 31 % 251).toByte() }
  private val sha = Download.hex(MessageDigest.getInstance("SHA-256").apply { update(body) })
  private val asked = Collections.synchronizedList(mutableListOf<String?>())
  private lateinit var server: ServerSocket
  private var reply: (String?) -> Pair<String, ByteArray> = { whole(body) }

  private fun whole(bytes: ByteArray, length: Int = bytes.size) =
    Pair("HTTP/1.1 200 OK\r\nContent-Length: $length\r\n", bytes)

  private fun rest(from: Int) =
    Pair(
      "HTTP/1.1 206 Partial Content\r\nContent-Length: ${body.size - from}\r\n" +
        "Content-Range: bytes $from-${body.size - 1}/${body.size}\r\n",
      body.copyOfRange(from, body.size),
    )

  @Before
  fun open() {
    server = ServerSocket(0, 5, InetAddress.getLoopbackAddress())
    thread(isDaemon = true) {
      while (!server.isClosed) {
        runCatching {
          server.accept().use { socket ->
            val lines = socket.getInputStream().bufferedReader()
            val head = generateSequence { lines.readLine()?.takeIf(String::isNotEmpty) }.toList()
            val range = head.firstOrNull { it.startsWith("Range:") }?.substringAfter(": ")
            asked.add(range)
            val (start, bytes) = reply(range)
            socket.getOutputStream().run {
              write("${start}Connection: close\r\n\r\n".toByteArray())
              write(bytes)
              flush()
            }
          }
        }
      }
    }
  }

  @After fun close() = server.close()

  private fun download() = Download(OkHttpClient.Builder().retryOnConnectionFailure(false).build(), folder.root)

  private fun Download.go(
    hash: String = sha,
    total: Long = body.size.toLong(),
    progress: (Long) -> Unit = {},
  ) = run("http://127.0.0.1:${server.localPort}/app.apk", hash, total, progress)

  private fun part() = File(folder.root, "$sha.part")

  private fun fails(code: String, job: () -> Unit) =
    assertEquals(code, assertThrows(UpdateError::class.java) { job() }.code)

  @Test
  fun keepsTheWholeFileAndReportsProgress() {
    File(folder.root, "older.apk").writeText("old")
    val seen = mutableListOf<Long>()
    val file = download().go { seen.add(it) }
    assertArrayEquals(body, file.readBytes())
    assertEquals(listOf(file.name), folder.root.list()!!.toList())
    assertEquals(seen.sorted(), seen)
    assertEquals(body.size.toLong(), seen.last())
  }

  @Test
  fun aFinishedFileIsNotDownloadedAgain() {
    download().go()
    download().go()
    assertEquals(1, asked.size)
  }

  @Test
  fun continuesAfterALostConnection() {
    reply = { whole(body.copyOf(120_000), body.size) }
    fails("network") { download().go() }
    val kept = part().length().toInt()
    assertTrue(kept > 0)
    reply = { rest(kept) }
    assertArrayEquals(body, download().go().readBytes())
    assertEquals(listOf(null, "bytes=$kept-"), asked.toList())
  }

  @Test
  fun startsAgainWhenTheServerSendsEverything() {
    part().writeBytes(ByteArray(500))
    assertArrayEquals(body, download().go().readBytes())
  }

  @Test
  fun aChangedFileIsRefusedAndRemoved() {
    reply = { whole(body.copyOf().also { it[9] = 99 }) }
    fails("damaged") { download().go() }
    reply = { whole(body + 1) }
    fails("damaged") { download().go() }
    assertEquals(0, folder.root.list()!!.size)
  }

  @Test
  fun aDamagedFinishedFileIsReplaced() {
    val file = download().go()
    file.writeBytes(ByteArray(body.size))
    assertArrayEquals(body, download().go().readBytes())
  }

  @Test
  fun refusesRedirectsMissingFilesAndBadRecords() {
    val strict = Download(Network.client(), folder.root)
    reply = { Pair("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/\r\nContent-Length: 0\r\n", ByteArray(0)) }
    fails("network") { strict.go() }
    reply = { Pair("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n", ByteArray(0)) }
    fails("gone") { download().go() }
    fails("damaged") { download().go(hash = "../$sha") }
    fails("damaged") { download().go(total = Download.LIMIT + 1) }
  }

  @Test
  fun aStoppedDownloadKeepsWhatItHas() {
    val download = download()
    fails("stopped") { download.go { download.stop() } }
    assertTrue(part().length() > 0)
    reply = { range -> range?.let { rest(it.removePrefix("bytes=").removeSuffix("-").toInt()) } ?: whole(body) }
    download.begin()
    assertArrayEquals(body, download.go().readBytes())
  }

  @Test
  fun onlyTheWebsiteCanServeAnUpdate() {
    assertTrue(Download.acceptable("https://thevibegrid.com/updates/android/VibeGrid-0.2.0.apk"))
    assertFalse(Download.acceptable("http://thevibegrid.com/updates/android/VibeGrid-0.2.0.apk"))
    assertFalse(Download.acceptable("https://thevibegrid.com.example.org/updates/android/a.apk"))
  }

  @Test
  fun onlyANewerBuildOfThisAppWithItsKeyIsInstalled() {
    val installed = Candidate("com.vibegrid.mobile", 10099, setOf("key"))
    val next = installed.copy(code = 20099)
    assertNull(Package.problem(next, installed, 20099))
    assertNull(Package.problem(next.copy(signers = setOf("key", "newer")), installed, 20099))
    assertEquals("damaged", Package.problem(null, installed, 20099))
    assertEquals("damaged", Package.problem(next, installed, 30099))
    assertEquals("other", Package.problem(next.copy(id = "com.example"), installed, 20099))
    assertEquals("old", Package.problem(installed, installed, 10099))
    assertEquals("signature", Package.problem(next.copy(signers = setOf("other")), installed, 20099))
  }

  @Test
  fun everyInstallerAnswerHasAName() {
    assertEquals("done", UpdateReceiver.name(PackageInstaller.STATUS_SUCCESS))
    assertEquals("cancelled", UpdateReceiver.name(PackageInstaller.STATUS_FAILURE_ABORTED))
    assertEquals("signature", UpdateReceiver.name(PackageInstaller.STATUS_FAILURE_CONFLICT))
    assertEquals("failed", UpdateReceiver.name(-99))
  }
}
