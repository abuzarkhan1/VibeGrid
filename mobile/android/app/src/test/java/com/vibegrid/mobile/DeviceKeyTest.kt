package com.vibegrid.mobile

import java.math.BigInteger
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceKeyTest {
  @Test
  fun padsShortCoordinates() {
    val bytes = DeviceKeyModule.fixed(BigInteger.valueOf(258))
    assertEquals(32, bytes.size)
    assertArrayEquals(byteArrayOf(1, 2), bytes.copyOfRange(30, 32))
    assertEquals(0, bytes.take(30).sumOf { it.toInt() })
  }

  @Test
  fun dropsTheSignByte() {
    val full = ByteArray(32) { 0xFF.toByte() }
    assertArrayEquals(full, DeviceKeyModule.fixed(BigInteger(1, full)))
  }
}
