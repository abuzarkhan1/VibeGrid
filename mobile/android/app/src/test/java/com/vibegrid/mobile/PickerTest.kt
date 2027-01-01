package com.vibegrid.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class PickerTest {
  @Test
  fun cleansNames() {
    assertEquals("passwd", PickerModule.cleanName("../../etc/passwd"))
    assertEquals("b.txt", PickerModule.cleanName("C:\\a\\b.txt"))
    assertEquals("file", PickerModule.cleanName(".."))
    assertEquals("ab.png", PickerModule.cleanName("a\u0000b.png"))
    assertEquals(120, PickerModule.cleanName("x".repeat(500)).length)
  }

  @Test
  fun samplesLargeImages() {
    assertEquals(1, PickerModule.sample(100, 100, 192))
    assertEquals(16, PickerModule.sample(4000, 3000, 192))
  }
}
