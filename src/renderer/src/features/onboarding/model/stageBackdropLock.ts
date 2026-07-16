/**
 * 舞台 backdrop 锁：引导/动态气泡的磨砂 scrim 激活期间给 <html> 打
 * `data-tour-stage` 标记。Chromium 里带 backdrop-filter 的图层（vibrancy 侧边栏、
 * composer 玻璃等）不会被上层 scrim 的 backdrop-filter 重新采样——它们会以清晰
 * 原样「浮出」舞台模糊。标记配合 TourOverlay.module.css 的全局规则把舞台下方
 * 所有 backdrop-filter 临时中和（scrim 盖住后 vibrancy 反正不可见）。
 *
 * 计数式：静态 tour 与 AI 动态气泡可能相邻切换，谁都在场时标记保持。
 */
let stageBackdropHolders = 0

export function acquireStageBackdrop(): () => void {
  stageBackdropHolders += 1
  document.documentElement.setAttribute('data-tour-stage', '')

  let released = false
  return () => {
    if (released) return
    released = true
    stageBackdropHolders = Math.max(0, stageBackdropHolders - 1)
    if (stageBackdropHolders === 0) {
      document.documentElement.removeAttribute('data-tour-stage')
    }
  }
}
