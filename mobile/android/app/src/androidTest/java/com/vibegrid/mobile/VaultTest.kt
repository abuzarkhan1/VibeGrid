package com.vibegrid.mobile

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class VaultTest {
  private val folder =
    File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "vault-test")
  private val secret: SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
  private val vault = VaultFiles(folder) { secret }

  @After
  fun clean() {
    folder.deleteRecursively()
  }

  @Test
  fun keepsAndRemovesRecords() {
    vault.write("cache/a", "hello")
    vault.write("draft/b", "")
    assertEquals("hello", vault.read("cache/a"))
    assertEquals("", vault.read("draft/b"))
    assertEquals(listOf("cache/a"), vault.names("cache/"))
    assertTrue(vault.size("cache/") > 0)
    vault.remove("cache/a")
    assertNull(vault.read("cache/a"))
  }

  @Test
  fun neverWritesPlainText() {
    vault.write("cache/a", "a very recognizable sentence")
    val bytes = folder.listFiles().orEmpty().single().readBytes()
    assertFalse(String(bytes, Charsets.ISO_8859_1).contains("recognizable"))
  }

  @Test
  fun rejectsRecordsMovedToAnotherName() {
    vault.write("one", "first")
    val source = folder.listFiles().orEmpty().single().readBytes()
    vault.write("two", "second")
    folder.listFiles().orEmpty().forEach { it.writeBytes(source) }
    assertEquals("first", vault.read("one"))
    assertTrue(runCatching { vault.read("two") }.isFailure)
  }
}
