package com.vibegrid.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.os.SystemClock
import android.view.View
import android.widget.FrameLayout
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.events.Event
import com.facebook.react.viewmanagers.ScannerViewManagerDelegate
import com.facebook.react.viewmanagers.ScannerViewManagerInterface
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors

class ScannerEvent(surface: Int, view: Int, private val name: String, private val data: WritableMap) :
  Event<ScannerEvent>(surface, view) {
  override fun getEventName() = name

  override fun getEventData() = data

  override fun canCoalesce() = false
}

object QrDecoder {
  private val hints =
    mapOf(
      DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
      DecodeHintType.TRY_HARDER to true,
    )

  fun decode(source: LuminanceSource): String? =
    read(source) ?: read(source.invert())

  private fun read(source: LuminanceSource): String? =
    try {
      QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), hints).text
    } catch (error: NotFoundException) {
      null
    } catch (error: ReaderException) {
      null
    }
}

@SuppressLint("ViewConstructor")
class ScannerView(private val themed: ThemedReactContext) : FrameLayout(themed) {
  private val preview =
    PreviewView(themed).apply {
      implementationMode = PreviewView.ImplementationMode.COMPATIBLE
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
  private val worker = Executors.newSingleThreadExecutor()
  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var lastValue = ""
  private var lastAt = 0L
  private var gone = false

  var active = false
    set(value) {
      if (field == value) return
      field = value
      update()
    }

  var torch = false
    set(value) {
      field = value
      camera?.cameraControl?.enableTorch(value)
    }

  init {
    addView(preview, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  private fun send(name: String, key: String, value: String) {
    val event =
      ScannerEvent(
        UIManagerHelper.getSurfaceId(this),
        id,
        name,
        Arguments.createMap().apply { putString(key, value) },
      )
    UIManagerHelper.getEventDispatcherForReactTag(themed, id)?.dispatchEvent(event)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    update()
  }

  override fun onDetachedFromWindow() {
    release()
    super.onDetachedFromWindow()
  }

  private fun release() {
    provider?.unbindAll()
    camera = null
  }

  private fun update() {
    if (!active || !isAttachedToWindow || gone) {
      release()
      return
    }
    val owner = themed.currentActivity as? LifecycleOwner
    val allowed =
      ContextCompat.checkSelfPermission(themed, Manifest.permission.CAMERA) ==
        PackageManager.PERMISSION_GRANTED
    if (owner == null || !allowed) {
      send(TROUBLE, "reason", if (allowed) "unavailable" else "denied")
      return
    }
    val future = ProcessCameraProvider.getInstance(themed)
    future.addListener(
      {
        if (!active || !isAttachedToWindow || gone) return@addListener
        try {
          bind(future.get().also { provider = it }, owner)
        } catch (error: Exception) {
          send(TROUBLE, "reason", "unavailable")
        }
      },
      ContextCompat.getMainExecutor(themed),
    )
  }

  private fun bind(cameras: ProcessCameraProvider, owner: LifecycleOwner) {
    val picture = Preview.Builder().build().apply { setSurfaceProvider(preview.surfaceProvider) }
    val analysis =
      ImageAnalysis.Builder()
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .build()
        .apply { setAnalyzer(worker, ::analyze) }
    cameras.unbindAll()
    camera =
      cameras.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, picture, analysis).also {
        it.cameraControl.enableTorch(torch)
      }
  }

  private fun analyze(image: ImageProxy) =
    image.use {
      val plane = it.planes[0]
      val stride = plane.rowStride
      val bytes = ByteArray(stride * it.height)
      plane.buffer.rewind()
      plane.buffer.get(bytes, 0, minOf(bytes.size, plane.buffer.remaining()))
      val source =
        PlanarYUVLuminanceSource(bytes, stride, it.height, 0, 0, it.width, it.height, false)
      val value = QrDecoder.decode(source) ?: return@use
      val now = SystemClock.elapsedRealtime()
      if (value == lastValue && now - lastAt < 2000) return@use
      lastValue = value
      lastAt = now
      post { if (active) send(SCANNED, "value", value) }
      Unit
    }

  override fun requestLayout() {
    super.requestLayout()
    post {
      measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
      )
      layout(left, top, right, bottom)
    }
  }

  fun dispose() {
    gone = true
    release()
    worker.shutdown()
  }

  companion object {
    const val SCANNED = "topScanned"
    const val TROUBLE = "topTrouble"
  }
}

class ScannerViewManager :
  SimpleViewManager<ScannerView>(), ScannerViewManagerInterface<ScannerView> {
  private val delegate = ScannerViewManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<ScannerView> = delegate

  override fun getName() = "ScannerView"

  override fun createViewInstance(context: ThemedReactContext) = ScannerView(context)

  override fun setActive(view: ScannerView, value: Boolean) {
    view.active = value
  }

  override fun setTorch(view: ScannerView, value: Boolean) {
    view.torch = value
  }

  override fun onDropViewInstance(view: ScannerView) {
    view.dispose()
    super.onDropViewInstance(view)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    mapOf(
      ScannerView.SCANNED to mapOf("registrationName" to "onScanned"),
      ScannerView.TROUBLE to mapOf("registrationName" to "onTrouble"),
    )
}
