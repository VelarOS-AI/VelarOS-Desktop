// 从当前 ScriptAct 的权威追踪提取数字；正文、参数、路径和错误文本不进入统计状态。
import { VelarFeaturesModule } from '@velaros-ai/capabilities/features'
import type { ActExecutionSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'
import { isFiniteNumber } from '@velaros-ai/velaros/core'

import { AgentConsoleCapability } from '@velaros-ai/host-runtime/ConsoleCapability'
import { emptySnapshot } from '../../domain/rules/AnalyticsRules'
import type {
  CounterName,
  DesktopProductAnalyticsMetricsSnapshot,
  MeasurementName,
} from '../../domain/types/AnalyticsTypes'
import type { ConversationRunOutcome } from '../../domain/types/ConversationTypes'

const FeatureCounters: Readonly<Record<string, CounterName>> = {
  'velaros:browser': 'features.browser',
  'velaros:devtools': 'features.browser',
  'velaros:cdp': 'features.browser',
  'velaros:external-browser': 'features.browser',
  'velaros:external-devtools': 'features.browser',
  'velaros:external-cdp': 'features.browser',
  [AgentConsoleCapability.specifier]: 'features.terminal',
  'velaros:web': 'features.web',
  [VelarFeaturesModule.specifier]: 'features.skills',
  'velaros:memory': 'features.memory',
  'velaros:widget': 'features.widget',
  'velaros:cua': 'features.computer',
  'velaros:project': 'features.project',
  'velaros:code': 'features.project',
}
const OutcomeCounters = {
  completed: 'runs.completed',
  failed: 'runs.failed',
  cancelled: 'runs.aborted',
  waiting: 'runs.waiting',
} satisfies Record<ConversationRunOutcome['status'], CounterName>

/** 一次提交的去重账只活到运行收尾；重读追踪只更新尚未落定的回执。 */
export class ConversationAnalytics {
  private readonly snapshot = emptySnapshot()
  private readonly seen = new Set<string>()
  private readonly models = new Map<
    string,
    { inputTokens: number; outputTokens: number; failed: boolean }
  >()
  private readonly executions = new Map<
    string,
    Pick<ActExecutionSummary, 'status' | 'durationMs'>
  >()
  private readonly invocations = new Map<
    string,
    ActTurnTrace['invocations'][number]['summary']['status']
  >()

  public record(trace: ActTurnTrace): void {
    const usage = trace.modelAccounting.usage
    this.models.set(trace.turnId, {
      inputTokens: isFiniteNumber(usage.inputTokens) ? Math.max(0, usage.inputTokens) : 0,
      outputTokens: isFiniteNumber(usage.outputTokens) ? Math.max(0, usage.outputTokens) : 0,
      failed: Boolean(trace.modelAccounting.error),
    })
    if (this.once(`turn:${trace.turnId}`)) {
      this.count('agent.turns')
      if (trace.repair > 0) this.count('agent.retries')
    }
    if (isFiniteNumber(trace.timing.modelMs) && this.once(`model:${trace.turnId}`))
      this.measure('model.latency.ms', trace.timing.modelMs)
    if (isFiniteNumber(trace.timing.firstTextMs) && this.once(`first:${trace.turnId}`))
      this.measure('model.firstText.ms', trace.timing.firstTextMs)
    for (const execution of trace.executions) {
      if (this.once(`execute:${execution.executionId}`)) {
        const language = execution.language ?? 'node'
        if (language === 'python') this.count('script.python')
        if (language === 'node') this.count('script.node')
      }
      this.executions.set(execution.executionId, {
        status: execution.status,
        durationMs: execution.durationMs,
      })
    }
    const observation = trace.observation.run
    if (observation && observation.collection?.status === 'collected') {
      if (this.once(`execute:${observation.executionId}`)) this.count('script.observe')
      this.executions.set(observation.executionId, {
        status: observation.status,
        durationMs: observation.durationMs,
      })
    }
    for (const agent of trace.agents)
      if (this.once(`agent:${agent.executionId}:${agent.id}`)) this.count('agent.subagents')
    for (const invocation of trace.invocations) {
      if (this.once(`call:${invocation.id}`)) {
        const feature = FeatureCounters[invocation.summary.moduleId]
        if (feature) this.count(feature)
        else if (/^(?:feature|skill):/u.test(invocation.summary.moduleId))
          this.count('features.skills')
      }
      this.invocations.set(invocation.id, invocation.summary.status)
    }
  }

  public finish(
    status: ConversationRunOutcome['status'],
    durationMs: number
  ): DesktopProductAnalyticsMetricsSnapshot {
    this.count('runs.started')
    this.count(OutcomeCounters[status])
    this.measure('run.ms', durationMs)
    for (const execution of this.executions.values()) {
      const outcome =
        execution.status === 'queued' || execution.status === 'running'
          ? 'unknown'
          : execution.status
      this.count(`script.${outcome}`)
      this.measure('script.ms', execution.durationMs)
    }
    for (const status of this.invocations.values()) {
      this.snapshot.toolCallCount++
      if (status === 'succeeded') this.snapshot.toolSuccessCount++
      if (status === 'failed') this.snapshot.toolFailureCount++
    }
    const model = {
      provider: 'configured',
      model: 'configured',
      calls: this.models.size,
      failures: 0,
      inputTokens: 0,
      outputTokens: 0,
    }
    for (const usage of this.models.values()) {
      model.inputTokens += usage.inputTokens
      model.outputTokens += usage.outputTokens
      if (usage.failed) model.failures++
    }
    this.snapshot.inputTokens = model.inputTokens
    this.snapshot.outputTokens = model.outputTokens
    if (model.calls > 0) this.snapshot.models.set('configured', model)
    return this.snapshot
  }

  private once(key: string): boolean {
    if (this.seen.has(key)) return false
    this.seen.add(key)
    return true
  }

  private count(name: CounterName): void {
    this.snapshot.counters.set(name, (this.snapshot.counters.get(name) ?? 0) + 1)
  }

  private measure(name: MeasurementName, value: Nullable<number>): void {
    if (!isFiniteNumber(value) || value < 0) return
    const milliseconds = Math.round(value)
    const metric = this.snapshot.measurements.get(name) ?? { count: 0, total: 0, maximum: 0 }
    metric.count++
    metric.total += milliseconds
    metric.maximum = Math.max(metric.maximum, milliseconds)
    this.snapshot.measurements.set(name, metric)
  }
}
