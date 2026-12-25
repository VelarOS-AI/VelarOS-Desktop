import type { DesktopProductAnalyticsMetricsSnapshot } from '../types/AnalyticsTypes'

/** 每批只持有产品指标与脱敏步骤。 */
export function emptySnapshot(): DesktopProductAnalyticsMetricsSnapshot {
  return {
    conversationCount: 0,
    traces: [],
    toolCallCount: 0,
    toolSuccessCount: 0,
    toolFailureCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    counters: new Map(),
    measurements: new Map(),
  }
}
