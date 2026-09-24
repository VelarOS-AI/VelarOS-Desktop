import type { SystemConfig } from '@velaros/ipc'

export type CounterName =
  | 'files.read'
  | 'files.created'
  | 'files.updated'
  | 'files.deleted'
  | 'features.browser'
  | 'features.terminal'
  | 'features.voice'
  | 'features.mods'
  | 'features.mcp'
  | 'errors'

export interface ModelMetrics {
  provider: string
  model: string
  calls: number
  failures: number
  inputTokens: number
  outputTokens: number
}

export interface WorkspaceMetrics {
  activeSeconds: number
  conversationCount: number
  toolCallCount: number
}

export interface SessionSummary {
  workspacePath: string | null
  toolCalls: number
  toolSuccesses: number
  toolFailures: number
  inputTokens: number
  outputTokens: number
  peakContextWindowPercent: number
  models: Map<string, ModelMetrics>
  counters: Map<CounterName, number>
}

export interface DesktopProductAnalyticsMetricsSnapshot {
  conversationCount: number
  toolCallCount: number
  toolSuccessCount: number
  toolFailureCount: number
  inputTokens: number
  outputTokens: number
  peakContextWindowPercent: number
  workspaces: Map<string, WorkspaceMetrics>
  models: Map<string, ModelMetrics>
  counters: Map<CounterName, number>
}

/** 产品改进选择与其回执；其余系统配置由配置模块持有。 */
export type ProductAnalyticsConsentState = Pick<
  SystemConfig['advancedRuntime'],
  | 'productAnalyticsEnabled'
  | 'productAnalyticsNoticeRequired'
  | 'productAnalyticsNoticeResolved'
  | 'productAnalyticsConsentDecision'
  | 'productAnalyticsConsentReceiptRecorded'
>
