package com.vibegrid.mobile

import com.facebook.react.modules.network.CookieJarContainer
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkTest {
  private val url = HttpUrl.Builder().scheme("https").host("studio.example.ts.net").build()
  private val cookie = Cookie.Builder().name("a").value("b").domain("studio.example.ts.net").build()

  @Test
  fun reactNativeCanAttachItsJarAndCookiesStillNeverApply() {
    val jar = Network.client().cookieJar
    assertTrue(jar is CookieJarContainer)
    val other =
      object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = error("saved")

        override fun loadForRequest(url: HttpUrl) = listOf(cookie)
      }
    (jar as CookieJarContainer).setCookieJar(other)
    jar.saveFromResponse(url, listOf(cookie))
    assertEquals(emptyList<Cookie>(), jar.loadForRequest(url))
  }

  @Test
  fun keepsNoCacheAndFollowsNoRedirects() {
    val client = Network.client()
    assertNull(client.cache)
    assertFalse(client.followRedirects)
    assertFalse(client.followSslRedirects)
  }
}
