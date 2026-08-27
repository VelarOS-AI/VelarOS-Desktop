import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

type CounterName =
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

interface ModelMetrics {
  provider: string
  model: string
  calls: number
  failures: number
  inputTokens: number
  outputTokens: number
}

interface WorkspaceMetrics {
  activeSeconds: number
  conversationCount: number
  toolCallCount: number
}

interface SessionSummary {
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

class DesktopProductAnalyticsMetrics {
  readonly #existingSessions = new Set<string>()
  readonly #sessionSummaries = new Map<string, SessionSummary>()
  #currentWorkspacePath: string | null = null
  #pending = emptySnapshot()

  public markSessionLoaded(sessionId: string): void {
    this.#existingSessions.add(sessionId)
  }

  public recordSessionSnapshot(
    sessionId: string,
    snapshot: ChatSessionStateSaveSnapshot,
    isNew: boolean
  ): void {
    const current = summarizeSnapshot(snapshot)
    const previous = this.#sessionSummaries.get(sessionId)
    this.#sessionSummaries.set(sessionId, current)
    if (current.workspacePath) this.#currentWorkspacePath = current.workspacePath
    if (!previous && (this.#existingSessions.has(sessionId) || !isNew)) return

    const baseline = previous ?? emptySessionSummary(current.workspacePath)
    const conversationDelta = previous ? 0 : 1
    const toolCallDelta = positiveDelta(current.toolCalls, baseline.toolCalls)
    this.#pending.conversationCount += conversationDelta
    this.#pending.toolCallCount += toolCallDelta
    this.#pending.toolSuccessCount += positiveDelta(current.toolSuccesses, baseline.toolSuccesses)
    this.#pending.toolFailureCount += positiveDelta(current.toolFailures, baseline.toolFailures)
    this.#pending.inputTokens += positiveDelta(current.inputTokens, baseline.inputTokens)
    this.#pending.outputTokens += positiveDelta(current.outputTokens, baseline.outputTokens)
    this.#pending.peakContextWindowPercent = Math.max(
      this.#pending.peakContextWindowPercent,
      current.peakContextWindowPercent
    )
    mergeModelDeltas(this.#pending.models, current.models, baseline.models)
    mergeCounterDeltas(this.#pending.counters, current.counters, baseline.counters)

    if (current.workspacePath) {
      const workspace = this.#pending.workspaces.get(current.workspacePath) ?? {
        activeSeconds: 0,
        conversationCount: 0,
        toolCallCount: 0,
      }
      workspace.conversationCount += conversationDelta
      workspace.toolCallCount += toolCallDelta
      this.#pending.workspaces.set(current.workspacePath, workspace)
    }
  }

  public recordActiveSeconds(seconds: number): void {
    if (!this.#currentWorkspacePath || seconds < 1) return
    const workspace = this.#pending.workspaces.get(this.#currentWorkspacePath) ?? {
      activeSeconds: 0,
      conversationCount: 0,
      toolCallCount: 0,
    }
    workspace.activeSeconds += seconds
    this.#pending.workspaces.set(this.#currentWorkspacePath, workspace)
  }

  public capture(): DesktopProductAnalyticsMetricsSnapshot {
    return cloneSnapshot(this.#pending)
  }

  public commit(snapshot: DesktopProductAnalyticsMetricsSnapshot): void {
    subtractSnapshot(this.#pending, snapshot)
  }

  public discardPending(): void {
    this.#pending = emptySnapshot()
  }
}

export const desktopProductAnalyticsMetrics = new DesktopProductAnalyticsMetrics()

function summarizeSnapshot(snapshot: ChatSessionStateSaveSnapshot): SessionSummary {
  const session = snapshot.session
  const runtime = record(session['runtime'])
  const usage = Array.isArray(runtime['usageTelemetry']) ? runtime['usageTelemetry'] : []
  const models = new Map<string, ModelMetrics>()
  let inputTokens = 0
  let outputTokens = 0
  for (const item of usage) {
    const value = record(item)
    const provider = metricDimension(value['provider'])
    const model = metricDimension(value['model'])
    const itemInputTokens = nonNegativeNumber(value['inputTokens'])
    const itemOutputTokens = nonNegativeNumber(value['outputTokens'])
    const key = `${provider}\0${model}`
    const current = models.get(key) ?? {
      provider,
      model,
      calls: 0,
      failures: 0,
      inputTokens: 0,
      outputTokens: 0,
    }
    current.calls += 1
    current.failures += usageFailed(value) ? 1 : 0
    current.inputTokens += itemInputTokens
    current.outputTokens += itemOutputTokens
    inputTokens += itemInputTokens
    outputTokens += itemOutputTokens
    models.set(key, current)
  }

  let toolCalls = 0
  let toolSuccesses = 0
  let toolFailures = 0
  const counters = new Map<CounterName, number>()
  for (const timeline of snapshot.timelines) {
    for (const message of timeline.messages) {
      for (const opaqueBlock of message.blocks) {
        const block = record(opaqueBlock)
        if (block['type'] !== 'tool-call') continue
        toolCalls += 1
        if (typeof block['error'] === 'string' && block['error'].trim()) {
          toolFailures += 1
          counters.set('errors', (counters.get('errors') ?? 0) + 1)
        } else if (block['result'] !== undefined || block['serializedResult'] !== undefined)
          toolSuccesses += 1
        const toolName = typeof block['toolName'] === 'string' ? block['toolName'] : ''
        for (const counter of toolCounters(toolName)) {
          counters.set(counter, (counters.get(counter) ?? 0) + 1)
        }
      }
    }
  }
  const estimate = record(runtime['lastContextUsageEstimate'])
  return {
    workspacePath: firstString(session['rootPath'], session['workspaceSourceRoot']),
    toolCalls,
    toolSuccesses,
    toolFailures,
    inputTokens,
    outputTokens,
    peakContextWindowPercent: Math.min(100, Math.round(nonNegativeNumber(estimate['percent']))),
    models,
    counters,
  }
}

function toolCounters(toolName: string): CounterName[] {
  const normalized = toolName.toLowerCase()
  const counters: CounterName[] = []
  if (normalized.includes('browser')) counters.push('features.browser')
  if (normalized.includes('terminal') || normalized.includes('command')) {
    counters.push('features.terminal')
  }
  if (normalized.includes('voice') || normalized.includes('speech')) counters.push('features.voice')
  if (normalized.includes('plugin') || normalized.includes('mod')) counters.push('features.mods')
  if (normalized.includes('mcp')) counters.push('features.mcp')
  if (/(read|open|view).*(file|project)|(file|project).*(read|open|view)/u.test(normalized)) {
    counters.push('files.read')
  }
  if (/create.*(file|directory)|(file|directory).*create/u.test(normalized)) {
    counters.push('files.created')
  }
  if (
    /(write|edit|patch|replace).*(file|project)|(file|project).*(write|edit|patch|replace)/u.test(
      normalized
    )
  ) {
    counters.push('files.updated')
  }
  if (/(delete|remove).*(file|directory)|(file|directory).*(delete|remove)/u.test(normalized)) {
    counters.push('files.deleted')
  }
  return counters
}

function usageFailed(value: Record<string, unknown>): boolean {
  const reasons = Array.isArray(value['finishReasons']) ? value['finishReasons'] : []
  return reasons.some((reason) => typeof reason === 'string' && /error|fail/iu.test(reason))
}

function mergeModelDeltas(
  target: Map<string, ModelMetrics>,
  current: Map<string, ModelMetrics>,
  baseline: Map<string, ModelMetrics>
): void {
  for (const [key, value] of current) {
    const previous = baseline.get(key)
    const delta = {
      provider: value.provider,
      model: value.model,
      calls: positiveDelta(value.calls, previous?.calls ?? 0),
      failures: positiveDelta(value.failures, previous?.failures ?? 0),
      inputTokens: positiveDelta(value.inputTokens, previous?.inputTokens ?? 0),
      outputTokens: positiveDelta(value.outputTokens, previous?.outputTokens ?? 0),
    }
    const pending = target.get(key) ?? {
      ...delta,
      calls: 0,
      failures: 0,
      inputTokens: 0,
      outputTokens: 0,
    }
    pending.calls += delta.calls
    pending.failures += delta.failures
    pending.inputTokens += delta.inputTokens
    pending.outputTokens += delta.outputTokens
    target.set(key, pending)
  }
}

function mergeCounterDeltas(
  target: Map<CounterName, number>,
  current: Map<CounterName, number>,
  baseline: Map<CounterName, number>
): void {
  for (const [name, value] of current) {
    const delta = positiveDelta(value, baseline.get(name) ?? 0)
    if (delta > 0) target.set(name, (target.get(name) ?? 0) + delta)
  }
}

function cloneSnapshot(
  value: DesktopProductAnalyticsMetricsSnapshot
): DesktopProductAnalyticsMetricsSnapshot {
  return {
    ...value,
    workspaces: new Map([...value.workspaces].map(([key, item]) => [key, { ...item }])),
    models: new Map([...value.models].map(([key, item]) => [key, { ...item }])),
    counters: new Map(value.counters),
  }
}

function subtractSnapshot(
  target: DesktopProductAnalyticsMetricsSnapshot,
  captured: DesktopProductAnalyticsMetricsSnapshot
): void {
  target.conversationCount = positiveDelta(target.conversationCount, captured.conversationCount)
  target.toolCallCount = positiveDelta(target.toolCallCount, captured.toolCallCount)
  target.toolSuccessCount = positiveDelta(target.toolSuccessCount, captured.toolSuccessCount)
  target.toolFailureCount = positiveDelta(target.toolFailureCount, captured.toolFailureCount)
  target.inputTokens = positiveDelta(target.inputTokens, captured.inputTokens)
  target.outputTokens = positiveDelta(target.outputTokens, captured.outputTokens)
  if (target.peakContextWindowPercent <= captured.peakContextWindowPercent) {
    target.peakContextWindowPercent = 0
  }
  subtractMap(target.workspaces, captured.workspaces, [
    'activeSeconds',
    'conversationCount',
    'toolCallCount',
  ])
  subtractMap(target.models, captured.models, ['calls', 'failures', 'inputTokens', 'outputTokens'])
  for (const [key, value] of captured.counters) {
    const remaining = positiveDelta(target.counters.get(key) ?? 0, value)
    if (remaining > 0) target.counters.set(key, remaining)
    else target.counters.delete(key)
  }
}

function subtractMap<T extends object>(
  target: Map<string, T>,
  captured: Map<string, T>,
  numericKeys: Array<keyof T>
): void {
  for (const [key, capturedValue] of captured) {
    const targetValue = target.get(key)
    if (!targetValue) continue
    let nonZero = false
    for (const numericKey of numericKeys) {
      const remaining = positiveDelta(
        Number(targetValue[numericKey]),
        Number(capturedValue[numericKey])
      )
      ;(targetValue as Record<keyof T, unknown>)[numericKey] = remaining
      if (remaining > 0) nonZero = true
    }
    if (!nonZero) target.delete(key)
  }
}

function emptySnapshot(): DesktopProductAnalyticsMetricsSnapshot {
  return {
    conversationCount: 0,
    toolCallCount: 0,
    toolSuccessCount: 0,
    toolFailureCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    peakContextWindowPercent: 0,
    workspaces: new Map(),
    models: new Map(),
    counters: new Map(),
  }
}

function emptySessionSummary(workspacePath: string | null): SessionSummary {
  return {
    workspacePath,
    toolCalls: 0,
    toolSuccesses: 0,
    toolFailures: 0,
    inputTokens: 0,
    outputTokens: 0,
    peakContextWindowPercent: 0,
    models: new Map(),
    counters: new Map(),
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function metricDimension(value: unknown): string {
  if (typeof value !== 'string') return 'unknown'
  return (
    value
      .trim()
      .replace(/[^A-Za-z0-9._:/+-]+/gu, '-')
      .slice(0, 120) || 'unknown'
  )
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

function positiveDelta(current: number, baseline: number): number {
  return Math.max(0, current - baseline)
}
