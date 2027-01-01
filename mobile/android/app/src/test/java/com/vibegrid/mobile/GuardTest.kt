package com.vibegrid.mobile

import androidx.biometric.BiometricPrompt
import org.junit.Assert.assertEquals
import org.junit.Test

class GuardTest {
  @Test
  fun namesEveryOutcome() {
    assertEquals("locked_out", GuardModule.outcome(BiometricPrompt.ERROR_LOCKOUT))
    assertEquals("unavailable", GuardModule.outcome(BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL))
    assertEquals("cancelled", GuardModule.outcome(BiometricPrompt.ERROR_USER_CANCELED))
    assertEquals("cancelled", GuardModule.outcome(BiometricPrompt.ERROR_NEGATIVE_BUTTON))
  }
}
