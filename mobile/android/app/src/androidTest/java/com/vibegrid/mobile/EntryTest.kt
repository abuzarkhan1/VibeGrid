package com.vibegrid.mobile

import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class EntryTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext

  @Test
  fun acceptsOnlyItsOwnLinks() {
    assertTrue(Entry.isOwnLink(Uri.parse("vibegrid-mobile://open/inbox")))
    assertFalse(Entry.isOwnLink(Uri.parse("https://open/inbox")))
    assertFalse(Entry.isOwnLink(Uri.parse("vibegrid-mobile://other/inbox")))
  }

  @Test
  fun refusesSharedPathsThatAreNotContent() {
    val own = "${context.packageName}.files"
    assertFalse(Entry.acceptable(Uri.parse("file:///data/data/x"), own))
    assertFalse(Entry.acceptable(Uri.parse("content://$own/camera/a"), own))
    assertFalse(Entry.acceptable(Uri.parse("content://0@$own/camera/a"), own))
    assertTrue(Entry.acceptable(Uri.parse("content://media/1"), own))
  }

  @Test
  fun handsOverEachIntentOnce() {
    Entry.take(context, Intent(Intent.ACTION_VIEW, Entry.link("inbox")), false)
    assertEquals("vibegrid-mobile://open/inbox", Entry.takeLink())
    assertNull(Entry.takeLink())
    Entry.take(context, Intent(Intent.ACTION_VIEW, Entry.link("inbox")), true)
    assertNull(Entry.takeLink())
  }
}
