export interface SectionMetric {
  top: number
}

export const AutoScrollSuspendEventName = 'velaros:auto-scroll-suspend'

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

export interface SectionNavigationTargetTopInput {
  metrics: SectionMetric[]
  currentScrollTop: number
  direction: 'previous' | 'next'
  snapThreshold: number
  maxScrollTop: number
}

export function resolveSectionNavigationTargetTop({
  metrics,
  currentScrollTop,
  direction,
  snapThreshold,
  maxScrollTop,
}: SectionNavigationTargetTopInput): number | undefined {
  const targetTop =
    direction === 'previous'
      ? findPreviousSectionTop(metrics, currentScrollTop, snapThreshold)
      : findNextSectionTop(metrics, currentScrollTop, snapThreshold)

  const finiteTargetTop = targetTop ?? Number.NaN
  if (!Number.isFinite(finiteTargetTop)) return undefined

  return Math.min(Math.max(Math.floor(finiteTargetTop), 0), Math.max(Math.floor(maxScrollTop), 0))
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
  previousScrollTop?: number
  currentScrollTop?: number
  isNearBottom?: boolean
  movementTolerancePx?: number
}

export interface ImmediateAutoScrollInput {
  pinned: boolean
  previousScrollTop?: number
  currentScrollTop?: number
  isNearBottom?: boolean
  movementTolerancePx?: number
}

export interface ScheduledAutoScrollInput {
  pinned: boolean
  scheduledScrollTop: number
  currentScrollTop: number
  isNearBottom: boolean
  movementTolerancePx?: number
}

export interface RestoredScrollTopInput {
  scrollTop: number
  maxScrollTop: number
}

export interface RestoredScrollTopDecision {
  nextScrollTop: number
  pendingScrollTop: Nullable<number>
  shouldPersist: boolean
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
  const didMoveAwayFromPinnedPosition =
    Math.abs(currentScrollTop - previousScrollTop) > upwardScrollTolerancePx

  if (isScrollingUp) return false

  if (isNearBottom) return true

  if (previousPinned && didMoveAwayFromPinnedPosition) return false

  return previousPinned
}

export function shouldAutoScrollAfterContentResize({
  pinned,
  previousScrollTop,
  currentScrollTop,
  isNearBottom,
  movementTolerancePx = 1,
}: AutoScrollAfterContentResizeInput): boolean {
  if (!pinned) return false

  if (
    isNumber(previousScrollTop) &&
    isNumber(currentScrollTop) &&
    isBoolean(isNearBottom) &&
    Math.abs(currentScrollTop - previousScrollTop) > movementTolerancePx &&
    !isNearBottom
  ) return false

  return pinned
}

export function shouldStartImmediateAutoScroll({
  pinned,
  previousScrollTop,
  currentScrollTop,
  isNearBottom,
  movementTolerancePx = 1,
}: ImmediateAutoScrollInput): boolean {
  if (!pinned) return false

  if (
    isNumber(previousScrollTop) &&
    isNumber(currentScrollTop) &&
    isBoolean(isNearBottom) &&
    Math.abs(currentScrollTop - previousScrollTop) > movementTolerancePx &&
    !isNearBottom
  ) return false

  return pinned
}

export function shouldCommitScheduledAutoScroll({
  pinned,
  scheduledScrollTop,
  currentScrollTop,
  isNearBottom,
  movementTolerancePx = 1,
}: ScheduledAutoScrollInput): boolean {
  if (!pinned) return false

  if (
    Math.abs(currentScrollTop - scheduledScrollTop) > movementTolerancePx &&
    !isNearBottom
  ) return false

  return true
}

export function resolveRestoredScrollTop({
  scrollTop,
  maxScrollTop,
}: RestoredScrollTopInput): RestoredScrollTopDecision {
  const normalizedScrollTop = Math.max(0, Math.floor(scrollTop))
  const normalizedMaxScrollTop = Math.max(0, Math.floor(maxScrollTop))
  const isPending = normalizedScrollTop > normalizedMaxScrollTop

  return {
    nextScrollTop: Math.min(normalizedScrollTop, normalizedMaxScrollTop),
    pendingScrollTop: isPending ? normalizedScrollTop : null,
    shouldPersist: !isPending,
  }
}
