import type { TaskObservation } from '@velaros-ai/host-runtime/TaskScheduler'
// 从当前 ScriptAct 追踪提取指标与模型标识；正文、参数、路径和错误文本不进入统计状态。
import { VelarFeaturesModule } from '@velaros-ai/capabilities/features'
import type { ActTurnTrace } from '@velaros-ai/velaros/contracts'
import { isFiniteNumber } from '@velaros-ai/velaros/core'

import { AgentConsoleCapability } from '@velaros-ai/host-runtime/ConsoleCapability'
import { ExecutionEvaluation } from '@shared/conversation/ExecutionEvaluation'
import { evaluationFacts } from './ConversationEvaluation'
import { analyticsModel, AnalyticsOperations } from '../../domain/rules/AnalyticsOperations'
import { emptySnapshot } from '../../domain/rules/AnalyticsRules'
import type {
  CounterName,
  ExecutionStep,
  ToolFamily,
  DesktopProductAnalyticsMetricsSnapshot,
  MeasurementName,
} from '../../domain/types/AnalyticsTypes'
import type {
  ConversationModelLimits,
  ConversationRunOutcome,
} from '../../domain/types/ConversationTypes'

const Families: Readonly<Record<string, ToolFamily>> = {
  'velaros:browser': 'browser',
  'velaros:devtools': 'browser',
  'velaros:cdp': 'browser',
  'velaros:external-browser': 'browser',
  'velaros:external-devtools': 'browser',
  'velaros:external-cdp': 'browser',
  [AgentConsoleCapability.specifier]: 'terminal',
  'velaros:web': 'web',
  [VelarFeaturesModule.specifier]: 'skills',
  'velaros:memory': 'memory',
  'velaros:system-memory': 'memory',
  'velaros:widget': 'widget',
  'velaros:cua': 'computer',
  'velaros:computer': 'computer',
  'velaros:project': 'project',
  'velaros:code': 'project',
}
const OutcomeCounters = {
  completed: 'runs.completed',
  failed: 'runs.failed',
  cancelled: 'runs.aborted',
  waiting: 'runs.waiting',
} satisfies Record<ConversationRunOutcome['status'], CounterName>

function numberOrNull(value: unknown): Nullable<number> {
  return isFiniteNumber(value) && value >= 0 ? Math.round(value) : null
}
function familyOf(moduleId: string): ToolFamily {
  if (Object.hasOwn(Families, moduleId)) return Families[moduleId]!
  return /^(?:feature|skill):/u.test(moduleId) ? 'skills' : 'other'
}

/** 只在进程内用真实 ID 去重，发送按本次执行重新编号的步骤。晚到的回执覆盖原步骤。 */
export class ConversationAnalytics {
  /** 复盘在执行快照提交后结算，只增记单个观测，不重算工作次数。 */
  public static background(event: TaskObservation) {
    const analytics = new ConversationAnalytics()
    analytics.environment(event)
    return analytics.snapshot
  }
  private readonly phases = new Map<string, Nullable<number>>()
  private readonly collaborations = new Set<string>()
  private participants = new Set<string>()
  public setParticipants(ids: readonly string[], binding?: 'bound' | 'unbound'): void {
    this.participants = new Set(ids)
    if (binding) this.count(`people.${binding}`)
  }
  private readonly snapshot = emptySnapshot()
  private readonly steps = new Map<string, ExecutionStep>()
  private readonly frames = new Map<string, Set<string>>()
  private readonly branches = new Map<string, number>()
  private readonly scripts = new Map<string, number>()

  private index(map: Map<string, number>, id: string): number {
    if (!map.has(id)) map.set(id, map.size + 1)
    return map.get(id)!
  }

  public record(
    trace: ActTurnTrace,
    limits?: ConversationModelLimits,
    auxiliary = false,
    driver?: string
  ): void {
    const branch = auxiliary ? this.index(this.branches, trace.sessionId) : 0
    const turn = trace.turn
    const key = `${branch}:${trace.turnId}`
    const frame = this.frames.get(key) ?? new Set<string>()
    this.frames.set(key, frame)
    const put = (id: string, step: ExecutionStep): void => {
      if (!this.steps.has(id)) frame.add(id)
      this.steps.set(id, step)
    }
    const accounting = trace.modelAccounting
    const { usage, collection, scripts, collected, calls } = evaluationFacts(trace)
    const previous = this.steps.get(key)
    const limit = limits && !limits.contextWindowEstimated ? numberOrNull(limits.inputTokens) : null
    put(key, {
      kind: 'model',
      ...analyticsModel(
        trace.requestSummary?.modelTruncated
          ? undefined
          : (trace.requestSummary?.model ?? (auxiliary ? undefined : driver))
      ),
      branch,
      turn,
      retry: trace.repair,
      result:
        trace.dispatched === false
          ? 'skipped'
          : accounting.error || accounting.outcome === 'rejected'
            ? 'failed'
            : accounting.status === 'settled'
              ? 'ok'
              : 'unknown',
      input: numberOrNull(usage.inputTokens),
      output: numberOrNull(usage.outputTokens),
      read: numberOrNull(usage.cacheReadTokens),
      write: numberOrNull(usage.cacheWriteTokens),
      limit: previous?.kind === 'model' ? previous.limit : limit,
      contextMs: numberOrNull(trace.timing.contextMs),
      ms: numberOrNull(trace.timing.modelMs),
      firstMs: numberOrNull(trace.timing.firstTextMs),
    })
    const scriptId = (id: string): number => this.index(this.scripts, `${branch}:${id}`)
    const registration = trace.observation.registration
    if (registration)
      put('registration:' + key, {
        kind: 'observe',
        branch,
        turn,
        result: registration.status,
      })
    if (collection === 'paused' || collection === 'reused')
      put('collection:' + key, { kind: 'observe', branch, turn, result: collection })
    for (const { execution, language } of [
      ...(collected ? [{ execution: collected, language: 'observe' as const }] : []),
      ...scripts,
    ]) {
      const script = scriptId(execution.executionId)
      put(`script:${script}`, {
        kind: 'script',
        branch,
        turn,
        script,
        reason: !execution.failure
          ? 'none'
          : execution.failure.code === 'SCRIPT_CHECK'
            ? 'check'
            : execution.failure.code === 'NEEDS_MODULES'
              ? 'modules'
              : execution.failure.code === 'UNSETTLED'
                ? 'unsettled'
                : execution.failure.code === 'INTERRUPTED'
                  ? 'interrupt'
                  : 'other',
        language,
        result:
          execution.status === 'queued' || execution.status === 'running'
            ? 'unknown'
            : execution.status,
        ms: numberOrNull(execution.durationMs),
      })
    }
    for (const call of calls) {
      const script = scriptId(call.executionId)
      const candidate = call.summary.moduleId.startsWith('velaros:')
        ? call.summary.moduleId.slice(8)
        : ''
      const module = Object.hasOwn(AnalyticsOperations, candidate) ? candidate : 'other'
      const operation = AnalyticsOperations[module]?.includes(call.summary.operation)
        ? call.summary.operation
        : 'other'
      put(`tool:${script}:${call.id}`, {
        kind: 'tool',
        branch,
        turn,
        script,
        family: familyOf(call.summary.moduleId),
        module,
        operation,
        result: call.summary.status,
        effect: call.summary.effect,
      })
    }
    const occurrences = new Map<string, number>()
    for (const agent of trace.agents) {
      const script = scriptId(agent.executionId)
      const base = `agent:${script}:${agent.id}`
      const phase = occurrences.get(base) ?? 0
      occurrences.set(base, phase + 1)
      const key = `${base}:${phase}`
      if (agent.profile === 'worker' || this.participants.has(agent.profile))
        this.phases.set(key, numberOrNull(agent.startedAt))
      if (this.participants.has(agent.profile)) this.collaborations.add(key)
      put(key, {
        kind: 'agent',
        branch,
        turn,
        script,
        child: this.index(this.branches, agent.sessionId),
        result: agent.status,
        ms: numberOrNull(agent.durationMs),
      })
    }
  }

  /** 观察及其调用发生在模型请求之前。回执晚到时仍归入原帧。 */
  private orderedSteps(): ExecutionStep[] {
    const ordered: ExecutionStep[] = []
    for (const frame of this.frames.values()) {
      const steps = [...frame].map((id) => this.steps.get(id)!)
      const observations = new Set(
        steps.flatMap((step) =>
          step.kind === 'script' && step.language === 'observe' ? [step.script] : []
        )
      )
      const phase = (step: ExecutionStep): number => {
        if (step.kind === 'observe')
          return step.result === 'paused' || step.result === 'reused' ? 0 : 2
        if (step.kind === 'model') return 1
        return 'script' in step && observations.has(step.script) ? 0 : 3
      }
      for (const step of steps.sort((a, b) => phase(a) - phase(b))) ordered.push(step)
    }
    return ordered
  }

  private recordTeam(status: ConversationRunOutcome['status'], durationMs: number): void {
    this.count('team.runs')
    this.count(`team.${status}`)
    this.measure('team.runMs', durationMs)
    const children = new Set<number>()
    const intervals = new Map<number, { at: number; child: number; delta: number }[]>()
    let complete = true
    let nested = false
    let failed = false
    for (const [key, start] of this.phases) {
      const step = this.steps.get(key)
      if (step?.kind !== 'agent') continue
      this.count('team.phases')
      children.add(step.child)
      if (step.branch !== 0) nested = true
      if (step.result === 'completed') this.count('team.childCompleted')
      if (step.result === 'failed') {
        this.count('team.childFailed')
        failed = true
      }
      if (step.result === 'cancelled' || step.result === 'interrupted')
        this.count('team.childInterrupted')
      this.measure('team.childMs', step.ms)
      if (start === null || step.ms === null) {
        complete = false
        continue
      }
      if (!step.ms) continue
      const events = intervals.get(step.branch) ?? []
      events.push(
        { at: start, child: step.child, delta: 1 },
        { at: start + step.ms, child: step.child, delta: -1 }
      )
      intervals.set(step.branch, events)
    }
    if (failed && status === 'completed') this.count('team.childFailureRecovered')
    this.measure('team.children', children.size)
    if (children.size > 1) this.count('team.multiple')
    if (nested) this.count('team.nested')
    if (!complete) {
      this.count('team.incompleteTiming')
      return
    }
    // 同一个父任务下，不同子会话的半开时间区间重叠才算并行。
    let peak = 0
    for (const events of intervals.values()) {
      const active = new Map<number, number>()
      for (const { child, delta } of events.sort((a, b) => a.at - b.at || a.delta - b.delta)) {
        const count = (active.get(child) ?? 0) + delta
        if (count) active.set(child, count)
        else active.delete(child)
        peak = Math.max(peak, active.size)
      }
    }
    this.measure('team.peak', peak)
    if (peak > 1) this.count('team.parallel')
  }

  public finish(
    status: ConversationRunOutcome['status'],
    durationMs: number,
    withPerson = false
  ): DesktopProductAnalyticsMetricsSnapshot {
    if (this.phases.size) this.recordTeam(status, durationMs)
    else {
      this.count('solo.runs')
      if (status === 'completed') this.count('solo.completed')
      this.measure('solo.runMs', durationMs)
    }
    this.count('product.runs')
    if (withPerson) {
      this.count('people.runs')
      if (status === 'completed') this.count('people.completed')
    }
    if (this.collaborations.size) this.count('people.collaboration')
    for (const key of this.collaborations) {
      this.count('people.delegated')
      const result = this.steps.get(key)?.result
      if (result === 'completed') this.count('people.delegatedCompleted')
      if (result === 'failed') this.count('people.delegatedFailed')
    }
    this.count('runs.started')
    this.count(OutcomeCounters[status])
    this.measure('run.ms', durationMs)
    const evaluation = new ExecutionEvaluation()
    let requests = 0
    for (const step of this.steps.values()) {
      switch (step.kind) {
        case 'model': {
          this.count('agent.turns')
          if (step.retry > 0) this.count('agent.retries')
          this.measure('context.ms', step.contextMs)
          if (step.result === 'skipped') break
          requests++
          this.measure('model.latency.ms', step.ms)
          this.measure('model.firstText.ms', step.firstMs)
          this.measure('context.inputTokens', step.input)
          if (step.limit && isFiniteNumber(step.input)) {
            const percent = Math.min(100, (step.input / step.limit) * 100)
            this.measure('context.percent', percent)
            if (percent >= 80) this.count('context.high')
          }
          if (step.retry > 0 && isFiniteNumber(step.input) && isFiniteNumber(step.output))
            this.measure('repair.tokens', step.input + step.output)
          this.measure('cache.writeTokens', step.write)
          const hit = evaluation.model(step.input, step.output, step.read, step.write)
          this.count(`cache.${hit}`)
          if (hit !== 'unknown') {
            this.measure('cache.inputTokens', step.input)
            this.measure('cache.readTokens', step.read)
          }
          break
        }
        case 'script':
          evaluation.script(step.language)
          this.count(`script.${step.result}`)
          this.measure('script.ms', step.ms)
          break
        case 'tool':
          if (step.module === 'agents' && step.operation === 'resume') this.count('team.resumes')
          if (step.module === 'agents' && (step.operation === 'send' || step.operation === 'reply'))
            this.count('team.messages')
          evaluation.tool(step.result)
          this.count(`features.${step.family}`)
          if (step.result === 'failed') {
            this.count(`tools.${step.family}.failed`)
          } else if (step.result !== 'succeeded') this.count(`tools.${step.result}`)
          break
        case 'agent':
          this.count('agent.subagents')
          break
      }
    }
    this.measure('run.turns', requests)
    this.measure('run.toolCalls', evaluation.toolCalls)
    if (
      requests &&
      [...this.steps.values()].every(
        (step) =>
          step.kind !== 'model' ||
          step.result === 'skipped' ||
          (isFiniteNumber(step.input) && isFiniteNumber(step.output))
      )
    ) {
      if (status === 'completed')
        this.measure('completed.tokens', evaluation.inputTokens + evaluation.outputTokens)
      this.measure(
        this.phases.size ? 'team.tokens' : 'solo.tokens',
        evaluation.inputTokens + evaluation.outputTokens
      )
    }
    this.snapshot.toolCallCount = evaluation.toolCalls
    this.snapshot.toolSuccessCount = evaluation.toolSuccesses
    this.snapshot.toolFailureCount = evaluation.toolFailures
    for (const [name, value] of [
      ['script.node', evaluation.nodeExecutions],
      ['script.python', evaluation.pythonExecutions],
      ['script.observe', evaluation.observations],
    ] as const)
      if (value) this.snapshot.counters.set(name, value)
    this.snapshot.inputTokens = evaluation.inputTokens
    this.snapshot.outputTokens = evaluation.outputTokens
    this.snapshot.traces.push({
      id: crypto.randomUUID(),
      steps: [...this.orderedSteps(), { kind: 'run', result: status, ms: Math.round(durationMs) }],
    })
    return this.snapshot
  }
  public environment(event: TaskObservation) {
    if ('counter' in event) return this.count(event.counter)
    if ('measure' in event) return this.measure(event.measure, event.value)
    this.count(`environment.${event.tool}.${event.status}`)
    if (event.status === 'failed' || event.status === 'unavailable')
      this.count(`environment.stage.${event.stage}`)
    this.measure('environment.ms', event.durationMs)
  }
  private count(name: CounterName): void {
    this.snapshot.counters.set(name, (this.snapshot.counters.get(name) ?? 0) + 1)
  }

  private measure(name: MeasurementName, value: Nullable<number>): void {
    if (!isFiniteNumber(value) || value < 0) return
    const sample = Math.round(value)
    const metric = this.snapshot.measurements.get(name) ?? { count: 0, total: 0, maximum: 0 }
    metric.count++
    metric.total += sample
    metric.maximum = Math.max(metric.maximum, sample)
    this.snapshot.measurements.set(name, metric)
  }
}
