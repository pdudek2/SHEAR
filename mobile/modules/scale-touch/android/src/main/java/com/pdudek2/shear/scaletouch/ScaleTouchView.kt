package com.pdudek2.shear.scaletouch

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import com.facebook.react.uimanager.PixelUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

// Says where the fingers on its children are, on the UI thread, so a mark can follow one while JS is busy.
// It only looks: the result of every touch is the one it would have without this view.
@SuppressLint("ViewConstructor")
class ScaleTouchView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onFinger by EventDispatcher<Map<String, Any>>()

  init {
    clipChildren = false
    clipToPadding = false
  }

  // React Native places the children.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> report(event, event.actionIndex, "move")
      MotionEvent.ACTION_MOVE -> for (index in 0 until event.pointerCount) report(event, index, "move")
      MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> report(event, event.actionIndex, "up")
      MotionEvent.ACTION_CANCEL -> for (index in 0 until event.pointerCount) report(event, index, "cancel")
    }
    return super.dispatchTouchEvent(event)
  }

  private fun report(event: MotionEvent, index: Int, phase: String) {
    val at = event.getX(index).coerceIn(0f, width.toFloat())
    onFinger(mapOf("finger" to event.getPointerId(index), "at" to PixelUtil.toDIPFromPixel(at).toDouble(), "phase" to phase))
  }
}
