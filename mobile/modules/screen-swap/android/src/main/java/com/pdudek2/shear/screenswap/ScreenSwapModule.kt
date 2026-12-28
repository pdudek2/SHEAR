package com.pdudek2.shear.screenswap

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenSwapModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScreenSwap")
    View(ScreenSwapView::class) {}
  }
}
