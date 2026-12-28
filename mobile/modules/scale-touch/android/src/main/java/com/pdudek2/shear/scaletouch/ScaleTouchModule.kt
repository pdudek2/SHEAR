package com.pdudek2.shear.scaletouch

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScaleTouchModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScaleTouch")
    View(ScaleTouchView::class) {
      Events("onFinger")
    }
  }
}
