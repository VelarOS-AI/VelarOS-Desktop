import type { SystemConfig } from '@velaros/ipc'

export type CounterName =
  | 'runs.started'
  | 'runs.completed'
  | 'runs.failed'
  | 'runs.aborted'
  | 'runs.waiting'
  | 'agent.turns'
  | 'agent.retries'
  | 'agent.subagents'
  | 'script.node'
  | 'script.python'
  | 'script.observe'
  | 'script.succeeded'
  | 'script.failed'
  | 'script.cancelled'
  | 'script.unknown'
  | 'features.browser'
  | 'features.terminal'
  | 'features.web'
  | 'features.skills'
  | 'features.memory'
  | 'features.widget'
  | 'features.computer'
  | 'features.project'
  | 'errors'

export type MeasurementName = 'run.ms' | 'script.ms' | 'model.latency.ms' | 'model.firstText.ms'

interface MeasurementMetrics {
  count: number
  total: number
  maximum: number
}

interface ModelMetrics {
  provider: string
  model: string
  calls: number
  failures: number
  inputTokens: number
  outputTokens: number
}

export interface DesktopProductAnalyticsMetricsSnapshot {
  conversationCount: number
  toolCallCount: number
  toolSuccessCount: number
  toolFailureCount: number
  inputTokens: number
  outputTokens: number
  models: Map<string, ModelMetrics>
  counters: Map<CounterName, number>
  measurements: Map<MeasurementName, MeasurementMetrics>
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
