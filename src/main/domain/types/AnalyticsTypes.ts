import type { TaskMeasurement, TaskMetric } from '@velaros-ai/host-runtime/TaskScheduler'
import type { EnvironmentEvent } from '@velaros-ai/host-runtime/EnvironmentManager'
export type ProductCounter =
  | 'memory.attempts'
  | 'memory.saved'
  | 'memory.failed'
  | 'memory.unconfirmed'
  | 'memory.cancelled'
  | 'memory.automatic'
  | 'memory.explicit'
  | 'memory.user'
  | 'memory.person'
  | 'memory.project'
  | 'memory.recalls'
  | 'memory.hits'
  | 'memory.readFailed'
  | 'people.created'
  | 'people.cloned'
  | 'people.removed'
  | 'people.bound'
  | 'people.unbound'
  | 'people.runs'
  | 'people.completed'
  | 'people.collaboration'
  | 'people.delegated'
  | 'people.delegatedCompleted'
  | 'people.delegatedFailed'
  | 'product.runs'

export type CounterName =
  | `task.${TaskMetric}`
  | `environment.${EnvironmentEvent['tool']}.${EnvironmentEvent['status']}`
  | `environment.stage.${EnvironmentEvent['stage']}`
  | ProductCounter
  | 'solo.runs'
  | 'team.runs'
  | 'solo.completed'
  | 'team.completed'
  | 'team.failed'
  | 'team.cancelled'
  | 'team.waiting'
  | 'team.multiple'
  | 'team.nested'
  | 'team.parallel'
  | 'team.incompleteTiming'
  | 'team.phases'
  | 'team.childCompleted'
  | 'team.childFailed'
  | 'team.childInterrupted'
  | 'team.resumes'
  | 'team.messages'
  | 'team.childFailureRecovered'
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
  | 'cache.hits'
  | 'cache.misses'
  | 'cache.unknown'
  | 'context.high'
  | 'tools.pending'
  | 'tools.cancelled'
  | 'features.other'
  | `tools.${ToolFamily}.failed`

export type MeasurementName =
  | TaskMeasurement
  | 'environment.ms'
  | 'run.ms'
  | 'team.children'
  | 'team.childMs'
  | 'solo.runMs'
  | 'team.runMs'
  | 'solo.tokens'
  | 'team.tokens'
  | 'team.peak'
  | 'script.ms'
  | 'model.latency.ms'
  | 'model.firstText.ms'
  | 'context.ms'
  | 'context.inputTokens'
  | 'context.percent'
  | 'cache.inputTokens'
  | 'cache.readTokens'
  | 'cache.writeTokens'
  | 'repair.tokens'
  | 'completed.tokens'
  | 'run.turns'
  | 'run.toolCalls'

export type ToolFamily =
  | 'browser'
  | 'terminal'
  | 'web'
  | 'skills'
  | 'memory'
  | 'widget'
  | 'computer'
  | 'project'
  | 'other'
export type ExecutionStep =
  | {
      kind: 'model'
      provider: string
      model: string
      turn: number
      branch: number
      result: 'ok' | 'failed' | 'unknown' | 'skipped'
      retry: number
      input: Nullable<number>
      output: Nullable<number>
      read: Nullable<number>
      write: Nullable<number>
      limit: Nullable<number>
      contextMs: Nullable<number>
      ms: Nullable<number>
      firstMs: Nullable<number>
    }
  | {
      kind: 'script'
      turn: number
      branch: number
      script: number
      reason: 'check' | 'modules' | 'unsettled' | 'interrupt' | 'other' | 'none'
      language: 'node' | 'python' | 'observe' | 'other'
      result: 'succeeded' | 'failed' | 'cancelled' | 'unknown'
      ms: Nullable<number>
    }
  | {
      kind: 'tool'
      turn: number
      branch: number
      script: number
      family: ToolFamily
      module: string
      operation: string
      result: 'pending' | 'succeeded' | 'failed' | 'cancelled'
      effect: 'none' | 'committed' | 'partial' | 'unknown'
    }
  | {
      kind: 'agent'
      turn: number
      branch: number
      script: number
      child: number
      result: 'running' | 'waiting' | 'completed' | 'cancelled' | 'failed' | 'interrupted'
      ms: Nullable<number>
    }
  | {
      kind: 'observe'
      branch: number
      turn: number
      result: 'updated' | 'unchanged' | 'cleared' | 'rejected' | 'selected' | 'paused' | 'reused'
    }
  | { kind: 'run'; result: 'completed' | 'failed' | 'cancelled' | 'waiting'; ms: number }

interface ExecutionTrace {
  id: string
  steps: ExecutionStep[]
}

interface MeasurementMetrics {
  count: number
  total: number
  maximum: number
}

export interface DesktopProductAnalyticsMetricsSnapshot {
  traces: ExecutionTrace[]
  conversationCount: number
  toolCallCount: number
  toolSuccessCount: number
  toolFailureCount: number
  inputTokens: number
  outputTokens: number
  counters: Map<CounterName, number>
  measurements: Map<MeasurementName, MeasurementMetrics>
}
