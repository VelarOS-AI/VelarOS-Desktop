import { createHash } from 'node:crypto'

import type { ContextResidencyEvent, JsonValue, RunArchive, ToolCallRecord } from '@velaros-ai/agent-lab/protocol'
import { classifyRunArchiveOutcome } from '@velaros-ai/agent-lab/workload'

interface DeliveredScenarioEvent {
  readonly id: string
  readonly deliveredAt: number
  readonly delivery: string
}

export interface ScenarioDiagnostics {
  readonly schema: 'velaros/agent-lab-scenario-diagnostics@1'
  readonly taskId: string
  readonly provider: string | null
  readonly model: string | null
  readonly outcome: string
  readonly outcomeDetail: string
  readonly qualityScore: number | null
  readonly durationMs: number
  readonly toolCalls: number
  readonly toolErrors: number
  readonly toolErrorRate: number
  readonly recoveredToolErrors: number
  readonly repeatedCalls: number
  readonly repeatedReads: number
  readonly pingPongTransitions: number
  readonly jitterEvents: number
  readonly p95ToolLatencyMs: number | null
  readonly peakContextTokens: number | null
  readonly contextWindow: number | null
  readonly contextCompactions: number
  readonly contextTokensSaved: number
  readonly compressionTargetMisses: number
  readonly userEventsExpected: number
  readonly userEventsDelivered: number
  readonly userEvents: readonly DeliveredScenarioEvent[]
  readonly findings: Readonly<Record<string, number>>
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.entries(value)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(',')}}`
}

function uniqueCalls(archive: RunArchive): ToolCallRecord[] {
  const calls = new Map<string, ToolCallRecord>()
  for (const leg of archive.legs) {
    for (const turn of leg.observation.turns) {
      for (const call of turn.toolCalls) calls.set(call.id, call)
    }
  }
  return [...calls.values()]
}

function callSignature(call: ToolCallRecord): string {
  return `${call.name}:${createHash('sha256').update(canonicalJson(call.input)).digest('hex')}`
}

function toolLatencies(calls: readonly ToolCallRecord[]): number[] {
  return calls
    .flatMap((call) =>
      call.startedAt !== null && call.finishedAt !== null && call.finishedAt >= call.startedAt
        ? [call.finishedAt - call.startedAt]
        : []
    )
    .sort((left, right) => left - right)
}

function percentile95(values: readonly number[]): number | null {
  if (values.length === 0) return null
  return values[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)] ?? null
}

function contextMetrics(events: readonly ContextResidencyEvent[]) {
  const compactions = events.filter((event) => {
    const cause = event.cause.toLocaleLowerCase('en-US')
    return (
      cause.includes('compact') ||
      cause.includes('distill') ||
      (event.beforeTokens !== null &&
        event.afterTokens !== null &&
        event.afterTokens < event.beforeTokens)
    )
  })
  return {
    contextCompactions: compactions.length,
    contextTokensSaved: compactions.reduce(
      (sum, event) =>
        sum + Math.max(0, (event.beforeTokens ?? 0) - (event.afterTokens ?? event.beforeTokens ?? 0)),
      0
    ),
    compressionTargetMisses: compactions.filter(
      (event) => event.payload.reachedTarget === false
    ).length,
  }
}

function eventRecords(value: unknown): DeliveredScenarioEvent[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { events?: unknown }).events)) return []
  return (value as { events: unknown[] }).events.flatMap((event) =>
    event &&
    typeof event === 'object' &&
    typeof (event as DeliveredScenarioEvent).id === 'string' &&
    typeof (event as DeliveredScenarioEvent).deliveredAt === 'number' &&
    typeof (event as DeliveredScenarioEvent).delivery === 'string'
      ? [event as DeliveredScenarioEvent]
      : []
  )
}

export function createScenarioDiagnostics(
  archive: RunArchive,
  scenarioEventTrace: unknown = null
): ScenarioDiagnostics {
  const calls = uniqueCalls(archive)
  const signatures = calls.map(callSignature)
  const repeatedCalls = signatures.filter(
    (signature, index) => signatures.indexOf(signature) !== index
  ).length
  const readCounts = new Map<string, number>()
  for (const call of calls) {
    if (!/(read|open|inspect|get|list|search|find)/iu.test(call.name)) continue
    const signature = callSignature(call)
    readCounts.set(signature, (readCounts.get(signature) ?? 0) + 1)
  }
  const repeatedReads = [...readCounts.values()].reduce(
    (sum, count) => sum + Math.max(0, count - 2),
    0
  )
  let pingPongTransitions = 0
  for (let index = 3; index < calls.length; index += 1) {
    if (
      calls[index]!.name === calls[index - 2]!.name &&
      calls[index - 1]!.name === calls[index - 3]!.name &&
      calls[index]!.name !== calls[index - 1]!.name
    ) {
      pingPongTransitions += 1
    }
  }
  const recoveredToolErrors = calls.filter((call, index) => {
    if (call.isError !== true) return false
    const signature = callSignature(call)
    return calls.slice(index + 1).some(
      (candidate) => callSignature(candidate) === signature && candidate.isError !== true
    )
  }).length
  const context = contextMetrics(archive.context?.epochs ?? [])
  const events = eventRecords(scenarioEventTrace)
  const outcome = classifyRunArchiveOutcome(archive)
  const scores = archive.legs.flatMap((leg) => (leg.score === null ? [] : [leg.score]))
  const findings = archive.findings.reduce<Record<string, number>>((counts, finding) => {
    counts[finding.detectorId] = (counts[finding.detectorId] ?? 0) + 1
    return counts
  }, {})
  const expectedEvents = archive.journey.legs.reduce((sum, leg) => {
    const value = leg.driverParameters.scenarioEvents
    return sum + (Array.isArray(value) ? value.length : 0)
  }, 0)
  const toolErrors = calls.filter((call) => call.isError === true).length
  return {
    schema: 'velaros/agent-lab-scenario-diagnostics@1',
    taskId: archive.journey.id,
    provider: archive.manifest.executor.provider,
    model: archive.manifest.executor.model,
    outcome: outcome.outcome,
    outcomeDetail: outcome.detail,
    qualityScore:
      scores.length > 0 ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
    durationMs: archive.manifest.finishedAt - archive.manifest.startedAt,
    toolCalls: calls.length,
    toolErrors,
    toolErrorRate: calls.length > 0 ? toolErrors / calls.length : 0,
    recoveredToolErrors,
    repeatedCalls,
    repeatedReads,
    pingPongTransitions,
    jitterEvents: repeatedCalls + repeatedReads + pingPongTransitions,
    p95ToolLatencyMs: percentile95(toolLatencies(calls)),
    peakContextTokens: archive.context?.peakTokens ?? null,
    contextWindow: archive.context?.windowLimit ?? null,
    ...context,
    userEventsExpected: expectedEvents,
    userEventsDelivered: events.length,
    userEvents: events,
    findings,
  }
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function renderScenarioDiagnosticsReport(
  diagnostics: readonly ScenarioDiagnostics[],
  metadata: { readonly seed: number; readonly generatedAt: number }
): string {
  const rows = diagnostics
    .map(
      (item) => `<tr><td>${escapeHtml(item.taskId)}</td><td>${escapeHtml(item.outcome)}</td><td>${item.qualityScore === null ? '—' : `${(item.qualityScore * 100).toFixed(1)}%`}</td><td>${(item.durationMs / 60_000).toFixed(1)} min</td><td>${item.toolErrors}/${item.toolCalls}</td><td>${item.contextCompactions}</td><td>${item.jitterEvents}</td><td>${item.userEventsDelivered}/${item.userEventsExpected}</td></tr>`
    )
    .join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Agent Lab 真实长任务报告</title><style>body{font:14px system-ui;margin:32px;color:#18202a}table{width:100%;border-collapse:collapse}th,td{padding:10px;border:1px solid #d7dde5;text-align:left}th{background:#f4f6f8}code{background:#f4f6f8;padding:2px 5px}</style></head><body><h1>Agent Lab 真实长任务报告</h1><p>seed <code>${metadata.seed}</code> · ${new Date(metadata.generatedAt).toISOString()}</p><table><thead><tr><th>任务</th><th>结果</th><th>质量</th><th>耗时</th><th>工具错误</th><th>压缩</th><th>抖动事件</th><th>用户变化</th></tr></thead><tbody>${rows}</tbody></table><h2>诊断明细</h2><pre>${escapeHtml(JSON.stringify(diagnostics, null, 2))}</pre></body></html>`
}
