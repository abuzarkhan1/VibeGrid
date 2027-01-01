package com.vibegrid.mobile

import com.facebook.react.modules.network.CookieJarContainer
import com.facebook.react.modules.network.OkHttpClientProvider
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient

class NoCookies : CookieJarContainer {
  override fun setCookieJar(cookieJar: CookieJar) = Unit

  override fun removeCookieJar() = Unit

  override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = Unit

  override fun loadForRequest(url: HttpUrl): List<Cookie> = emptyList()
}

object Network {
  fun client(): OkHttpClient =
    OkHttpClientProvider.createClientBuilder()
      .cookieJar(NoCookies())
      .cache(null)
      .followRedirects(false)
      .followSslRedirects(false)
      .build()
}
