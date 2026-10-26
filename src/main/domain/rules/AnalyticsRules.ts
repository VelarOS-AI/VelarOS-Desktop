import type {
  DesktopProductAnalyticsMetricsSnapshot,
  ProductAnalyticsConsentState,
} from '../types/AnalyticsTypes'

/** 上传要求用户已允许，且当前选择已获得 Cloud 回执。 */
export function isProductAnalyticsReady(state: ProductAnalyticsConsentState): boolean {
  return (
    state.productAnalyticsEnabled &&
    state.productAnalyticsNoticeResolved &&
    state.productAnalyticsConsentDecision === 'allowed' &&
    state.productAnalyticsConsentReceiptRecorded
  )
}

/** 允许和拒绝都需要同步回执；未作选择或已记录时没有待发送内容。 */
export function pendingConsentDecision(
  state: ProductAnalyticsConsentState
): 'allowed' | 'declined' | undefined {
  if (
    !state.productAnalyticsNoticeResolved ||
    state.productAnalyticsConsentReceiptRecorded ||
    state.productAnalyticsConsentDecision === 'unresolved'
  )
    return undefined
  return state.productAnalyticsConsentDecision
}

/** 仅选择及回执的变化产生新代次；普通系统设置变化不触发同步。 */
export function sameConsentSelection(
  previous: ProductAnalyticsConsentState,
  next: ProductAnalyticsConsentState
): boolean {
  return (
    previous.productAnalyticsNoticeResolved === next.productAnalyticsNoticeResolved &&
    previous.productAnalyticsConsentDecision === next.productAnalyticsConsentDecision &&
    previous.productAnalyticsConsentReceiptRecorded === next.productAnalyticsConsentReceiptRecorded
  )
}

/** 新版批次只包含固定字段和数字汇总。 */
export function emptySnapshot(): DesktopProductAnalyticsMetricsSnapshot {
  return {
    conversationCount: 0,
    toolCallCount: 0,
    toolSuccessCount: 0,
    toolFailureCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    models: new Map(),
    counters: new Map(),
    measurements: new Map(),
  }
}
