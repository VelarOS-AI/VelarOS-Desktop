export interface SectionMetric {
  top: number
}

export function findPreviousSectionTop(
  metrics: SectionMetric[],
  anchorTop: number,
  snapThreshold: number
): number | undefined {
  for (let index = metrics.length - 1; index >= 0; index -= 1) {
    const metric = metrics[index]
    if (metric && metric.top < anchorTop - snapThreshold) return metric.top
  }

  return undefined
}

export function findNextSectionTop(
  metrics: SectionMetric[],
  anchorTop: number,
  snapThreshold: number
): number | undefined {
  for (const metric of metrics) {
    if (metric.top > anchorTop + snapThreshold) return metric.top
  }

  return undefined
}

export interface AutoScrollPinnedAfterResetInput {
  currentPinned: boolean
  resetKeyChanged: boolean
}

export interface AutoScrollPinnedAfterScrollInput {
  previousPinned: boolean
  previousScrollTop: number
  currentScrollTop: number
  isNearBottom: boolean
  upwardScrollTolerancePx?: number
}

export interface AutoScrollAfterContentResizeInput {
  pinned: boolean
}

export function resolveAutoScrollPinnedAfterReset({
  currentPinned,
  resetKeyChanged,
}: AutoScrollPinnedAfterResetInput): boolean {
  return resetKeyChanged ? true : currentPinned
}

export function resolveAutoScrollPinnedAfterScroll({
  previousPinned,
  previousScrollTop,
  currentScrollTop,
  isNearBottom,
  upwardScrollTolerancePx = 1,
}: AutoScrollPinnedAfterScrollInput): boolean {
  const isScrollingUp = currentScrollTop < previousScrollTop - upwardScrollTolerancePx

  if (isScrollingUp) return false

  if (isNearBottom) return true

  return previousPinned
}

export function shouldAutoScrollAfterContentResize({
  pinned,
}: AutoScrollAfterContentResizeInput): boolean {
  return pinned
}
