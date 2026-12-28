package com.pdudek2.shear.screenswap

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import com.swmansion.rnscreens.ScreenStack
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

// React empties a removed screen at once, but react-native-screens swaps it in a later UI message. A frame drawn in
// between is blank, so it is skipped and the last one stays on the display.
@SuppressLint("ViewConstructor")
class ScreenSwapView(context: Context, appContext: AppContext) : ExpoView(context, appContext), ViewTreeObserver.OnPreDrawListener {
  private var stack: ScreenStack? = null
  private var skipped = 0

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(this)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(this)
    stack = null
    skipped = 0
    super.onDetachedFromWindow()
  }

  override fun onPreDraw(): Boolean {
    val current = stack?.takeIf { it.isAttachedToWindow } ?: (parent as? ViewGroup)?.let(::findStack)
    stack = current
    if (current == null) return true
    val shown = current.topScreen ?: return true
    val removed = shown.container == null && shown.childCount == 0 && current.screenCount > 0
    if (!removed) skipped = 0
    // Android can check twice before the swap runs; the limit keeps drawing from ever stopping.
    if (!removed || skipped == 2) return true
    skipped++
    return false
  }

  private fun findStack(root: ViewGroup): ScreenStack? {
    val queue = ArrayDeque<View>(listOf(root))
    while (queue.isNotEmpty()) {
      val view = queue.removeFirst()
      if (view is ScreenStack) return view
      if (view is ViewGroup) for (i in 0 until view.childCount) queue.add(view.getChildAt(i))
    }
    return null
  }
}
