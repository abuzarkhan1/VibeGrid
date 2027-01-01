package com.vibegrid.mobile

import com.google.zxing.BarcodeFormat
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QrDecoderTest {
  private fun picture(text: String, dark: Int, light: Int): RGBLuminanceSource {
    val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 300, 300)
    val pixels = IntArray(300 * 300) { if (matrix[it % 300, it / 300]) dark else light }
    return RGBLuminanceSource(300, 300, pixels)
  }

  @Test
  fun readsNormalAndInvertedCodes() {
    val text = "vibegrid pairing ${"x".repeat(200)}"
    assertEquals(text, QrDecoder.decode(picture(text, 0x000000, 0xFFFFFF)))
    assertEquals(text, QrDecoder.decode(picture(text, 0xFFFFFF, 0x000000)))
  }

  @Test
  fun ignoresBlankPictures() {
    assertNull(QrDecoder.decode(RGBLuminanceSource(64, 64, IntArray(64 * 64))))
  }
}
