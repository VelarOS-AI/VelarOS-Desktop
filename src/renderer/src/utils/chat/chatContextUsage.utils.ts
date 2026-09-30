type ChatContextUsageTone = 'safe' | 'warning' | 'danger'

const MinimumVisibleContextUsageRingPercent = 3
/** 色阶只表示余量：占可用窗口 90% 起提示，超过 100% 表示请求已超出可用窗口。 */
const ContextUsageWarningPercent = 90
const ContextUsageOverflowPercent = 100

/** 按完整输入占可用容量的比例显示；颜色只表示余量，压缩决策由运行时自动完成。 */
export function resolveChatContextUsageTone(percent: number): ChatContextUsageTone {
  if (percent > ContextUsageOverflowPercent) return 'danger'

  if (percent >= ContextUsageWarningPercent) return 'warning'

  return 'safe'
}

export function formatChatContextUsagePercent(percent: number): string {
  if (percent > 0 && percent < 0.1) return '<0.1%'

  if (percent >= 100) return `${Math.round(percent)}%`

  if (percent >= 10) return `${Math.round(percent)}%`

  return `${percent.toFixed(1)}%`
}

/**
 * 环的弧长。
 *
 * 3% 地板是**可读性下限**，不是另一把尺子：20px 圆环上 3% 弧长只有约 2px，再小就是零像素，
 * 「有一点点」和「一点没有」会画成同一个样子。它只在真值本身小于 3% 时生效——那一档谁也不会
 * 从弧长上读数，读数看 tooltip。
 */
export function formatChatContextUsageRingProgress(percent: number): string {
  const clampedPercent = Math.min(100, Math.max(0, percent))
  const visiblePercent =
    clampedPercent > 0 && clampedPercent < MinimumVisibleContextUsageRingPercent
      ? MinimumVisibleContextUsageRingPercent
      : clampedPercent

  return `${visiblePercent}%`
}
