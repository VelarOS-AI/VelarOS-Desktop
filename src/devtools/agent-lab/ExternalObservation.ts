// 用途：给 Agent Lab 进程外的监督者持续暴露每轮上下文、工具链、决策与安全终止入口。
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { VelarHooksClient } from '@velaros-ai/agent-lab/drivers'
import type { JsonValue } from '@velaros-ai/agent-lab/protocol'

import {
  type DesktopExecutionIssueSummary,
  readDesktopExecutionIssueSummary,
} from './DesktopExecutionEvidence'

export type ActiveScenarioStatus = 'starting' | 'running' | 'passed' | 'failed' | 'finished'

export interface ActiveScenarioRun {
  readonly schema: 'velaros/agent-lab-active-scenario@1'
  readonly pid: number
  readonly sampleId: string
  readonly seed: number
  readonly taskId: string | null
  readonly sessionId: string | null
  readonly workspaceRoot: string | null
  readonly output: string
  readonly status: ActiveScenarioStatus
  readonly startedAt: number
  readonly updatedAt: number
  readonly completed: number
  readonly total: number
}

interface ObservationAnalysis {
  readonly schema: 'velaros/agent-lab-external-observation@1'
  readonly sessionId: string
  readonly capturedAt: number
  readonly turns: number
  readonly toolCalls: number
  readonly toolErrors: number
  readonly repeatedCalls: number
  readonly nativeRuns: number
  readonly nativeRunErrors: number
  readonly modelRequests: number
  readonly modelRequestErrors: number
  readonly modelStreamStalls: number
  readonly executionErrorCodes: Readonly<Record<string, number>>
  readonly contextEpochs: number
  readonly contextCompactions: number
  readonly contextTokensSaved: number
  readonly contextPercent: number | null
  readonly peakContextPercent: number | null
  readonly noProgressMs: number
  readonly supervisorRecommendation: 'continue' | 'inspect' | 'consider-abort'
  readonly supervisorReasons: readonly string[]
  readonly running: boolean | null
  readonly awaitingInput: boolean
  readonly awaitingConfirmation: boolean
  readonly finishReasons: readonly string[]
}

interface ObservationProgress {
  readonly signature: string
  readonly at: number
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function values(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function string(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function boolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function safeSegment(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120) || 'turn'
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

export async function writeActiveScenarioRun(
  path: string,
  value: ActiveScenarioRun
): Promise<void> {
  await writeJsonAtomic(resolve(path), value)
}

export async function readActiveScenarioRun(path: string): Promise<ActiveScenarioRun | null> {
  const value = await readFile(resolve(path), 'utf8').then(JSON.parse).catch(() => null)
  return record(value)?.schema === 'velaros/agent-lab-active-scenario@1'
    ? (value as ActiveScenarioRun)
    : null
}

function debugTurns(debug: unknown): Array<Record<string, unknown>> {
  const root = record(debug)
  return values(root?.turns).flatMap((turn) => (record(turn) ? [record(turn)!] : []))
}

function executionSpanTurns(debug: unknown): Array<Record<string, unknown>> {
  const root = record(debug)
  const spans = record(root?.executionSpans)
  return values(spans?.turns).flatMap((turn) => (record(turn) ? [record(turn)!] : []))
}

function toolParts(turn: Record<string, unknown>): Array<Record<string, unknown>> {
  return values(turn.messages).flatMap((message) =>
    values(record(message)?.content).flatMap((part) => {
      const item = record(part)
      return item?.type === 'tool-call' || item?.type === 'tool-result' ? [item] : []
    })
  )
}

function turnId(turn: Record<string, unknown>, index: number): string {
  return string(turn.id) ?? `turn-${number(turn.turn) ?? index + 1}`
}

export function summarizeObservedTurns(debug: unknown): number {
  const root = record(debug)
  const executionSpans = record(root?.executionSpans)
  return Math.max(
    debugTurns(debug).length,
    number(root?.turnCount) ?? 0,
    number(executionSpans?.turnCount) ?? 0
  )
}

function toolCallSignature(part: Record<string, unknown>): string | null {
  if (part.type !== 'tool-call') return null
  const name = string(part.toolName) ?? string(part.tool) ?? 'unknown'
  return `${name}:${JSON.stringify(part.input ?? part.args ?? null)}`
}

function meaningfulError(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0) return false
  return typeof value !== 'string' || value.trim().length > 0
}

export function observedToolResultIsError(value: unknown): boolean {
  const part = record(value)
  if (!part) return false
  if (part.type !== 'tool-result') return false
  if (part.isError === true) return true
  const output = record(part.output ?? part.result)
  if (output?.isError === true || output?.type === 'error' || output?.type === 'error-text') return true
  const serialized = string(output?.value)
  if (!serialized) return false
  try {
    const parsed = record(JSON.parse(serialized))
    return parsed?.isError === true || meaningfulError(parsed?.error)
  } catch {
    return false
  }
}

function finishReasons(turns: ReadonlyArray<Record<string, unknown>>): string[] {
  return turns.flatMap((turn) =>
    values(turn.messages).flatMap((message) =>
      values(record(message)?.content).flatMap((part) => {
        const item = record(part)
        return item?.type === 'finish' && typeof item.reason === 'string' ? [item.reason] : []
      })
    )
  )
}

export function summarizeObservedContextCompactions(residency: readonly unknown[]): {
  contextCompactions: number
  contextTokensSaved: number
} {
  const compactions = residency.flatMap((value) => {
    const event = record(value)
    if (!event) return []
    const cause = string(event.cause)?.toLocaleLowerCase('en-US') ?? ''
    const before = number(event.beforeTokens)
    const after = number(event.afterTokens)
    return cause.includes('compact') || cause.includes('distill') ||
      (before !== null && after !== null && after < before)
      ? [{ before, after }]
      : []
  })
  return {
    contextCompactions: compactions.length,
    contextTokensSaved: compactions.reduce(
      (sum, event) => sum + Math.max(0, (event.before ?? 0) - (event.after ?? event.before ?? 0)),
      0
    ),
  }
}

export function recommendExternalObservationAction(
  analysis: Pick<
    ObservationAnalysis,
    'running' | 'noProgressMs' | 'toolErrors' | 'repeatedCalls' | 'modelRequestErrors' | 'modelStreamStalls'
  >,
  warnAfterMs: number
): Pick<ObservationAnalysis, 'supervisorRecommendation' | 'supervisorReasons'> {
  const reasons: string[] = []
  if (analysis.running === true && analysis.noProgressMs >= warnAfterMs * 2) {
    reasons.push(`执行已连续 ${analysis.noProgressMs}ms 没有可观测进展`)
  }
  if (analysis.running === true && analysis.toolErrors >= 5) {
    reasons.push(`工具错误已累计 ${analysis.toolErrors} 次，超过监督终止阈值`)
  }
  if (analysis.running === true && analysis.repeatedCalls >= 3) {
    reasons.push(`检测到 ${analysis.repeatedCalls} 次相邻重复工具调用`)
  }
  if (reasons.length > 0)
    return { supervisorRecommendation: 'consider-abort', supervisorReasons: reasons }
  if (analysis.running === true && analysis.noProgressMs >= warnAfterMs) {
    reasons.push(`执行已连续 ${analysis.noProgressMs}ms 没有可观测进展`)
  }
  if (analysis.modelStreamStalls > 0) reasons.push(`模型流停滞 ${analysis.modelStreamStalls} 次`)
  if (analysis.modelRequestErrors > 0) reasons.push(`模型请求错误 ${analysis.modelRequestErrors} 次`)
  if (analysis.toolErrors > 0) reasons.push(`工具错误 ${analysis.toolErrors} 次`)
  return {
    supervisorRecommendation: reasons.length > 0 ? 'inspect' : 'continue',
    supervisorReasons: reasons,
  }
}

function analyzeObservation(
  sessionId: string,
  status: unknown,
  debug: unknown,
  executionIssues: DesktopExecutionIssueSummary
): ObservationAnalysis {
  const runtime = record(status)
  const turns = debugTurns(debug)
  // 每个 debug turn 都携带截至该轮的累计消息；只读最新轮，避免把历史调用重复累计。
  const parts = toolParts(turns.at(-1) ?? {})
  const calls = new Map<string, Record<string, unknown>>()
  const results = new Map<string, Record<string, unknown>>()
  for (const [index, part] of parts.entries()) {
    const id = string(part.toolCallId) ?? `${String(part.type)}-${index}`
    if (part.type === 'tool-call') calls.set(id, part)
    if (part.type === 'tool-result') results.set(id, part)
  }
  const signatures = [...calls.values()].flatMap((part) => {
    const signature = toolCallSignature(part)
    return signature ? [signature] : []
  })
  const context = record(record(debug)?.context)
  const residency = values(context?.residencyLedger)
  const compaction = summarizeObservedContextCompactions(residency)
  const contextUsage = record(context?.lastContextUsageEstimate)
  const governance = record(context?.governance)
  const contextTokens = number(runtime?.contextTokens)
  const contextWindow = number(runtime?.contextWindow)
  const contextPercent =
    number(runtime?.contextPercent) ??
    number(contextUsage?.percent) ??
    (contextTokens !== null && contextWindow !== null && contextWindow > 0
      ? (contextTokens / contextWindow) * 100
      : null)
  return {
    schema: 'velaros/agent-lab-external-observation@1',
    sessionId,
    capturedAt: Date.now(),
    turns: summarizeObservedTurns(debug),
    toolCalls: Math.max(signatures.length, executionIssues.toolExecutions),
    toolErrors: Math.max(
      [...results.values()].filter(observedToolResultIsError).length,
      executionIssues.toolExecutionErrors
    ),
    repeatedCalls: signatures.filter(
      (signature, index) => index > 0 && signatures[index - 1] === signature
    ).length,
    nativeRuns: executionIssues.nativeRuns,
    nativeRunErrors: executionIssues.nativeRunErrors,
    modelRequests: executionIssues.modelRequests,
    modelRequestErrors: executionIssues.modelRequestErrors,
    modelStreamStalls: executionIssues.modelStreamStalls,
    executionErrorCodes: executionIssues.errorCodes,
    contextEpochs: Math.max(residency.length, number(governance?.epoch) ?? 0),
    ...compaction,
    contextPercent,
    peakContextPercent: contextPercent,
    noProgressMs: 0,
    supervisorRecommendation: 'continue',
    supervisorReasons: [],
    running: boolean(runtime?.running),
    awaitingInput: runtime?.hasPendingInput === true,
    awaitingConfirmation: runtime?.hasPendingConfirmation === true,
    finishReasons: finishReasons(turns.slice(-1)),
  }
}

async function hookData(
  client: VelarHooksClient,
  payload: Record<string, JsonValue>
): Promise<unknown> {
  const response = await client.command(payload)
  if (!response.ok) throw new Error(`Observation hook failed: ${JSON.stringify(response.error)}`)
  return response.data ?? null
}

async function captureSession(input: {
  readonly client: VelarHooksClient
  readonly sessionId: string
  readonly output: string
  readonly turnRevisions: Map<string, string>
}): Promise<ObservationAnalysis> {
  const [status, transcript, debug] = await Promise.all([
    hookData(input.client, { kind: 'get_runtime_status', sessionId: input.sessionId }),
    hookData(input.client, { kind: 'get_transcript', sessionId: input.sessionId, limit: 500 }),
    hookData(input.client, {
      kind: 'get_debug',
      sessionId: input.sessionId,
      limit: 500,
      full: true,
    }),
  ])
  const sessionRoot = join(input.output, safeSegment(input.sessionId))
  await Promise.all([
    writeJsonAtomic(join(sessionRoot, 'latest-status.json'), status),
    writeJsonAtomic(join(sessionRoot, 'latest-transcript.json'), transcript),
    writeJsonAtomic(join(sessionRoot, 'latest-debug.json'), debug),
  ])
  const turns = debugTurns(debug)
  const context = record(record(debug)?.context)
  for (const [index, turn] of turns.entries()) {
    const id = turnId(turn, index)
    const turnSequence = number(turn.turn) ?? index + 1
    const isLatestTurn = index === turns.length - 1
    // debug.turns 是累计数组；全局 context 每次变化时不能把所有历史 turn 再复制一遍。
    // 只有当前可变 turn 绑定捕获时上下文，历史 turn 以自身内容稳定归档。
    const turnContext = isLatestTurn ? context : null
    const revision = createHash('sha256')
      .update(JSON.stringify({ context: turnContext, turn }))
      .digest('hex')
    if (input.turnRevisions.get(id) === revision) continue
    input.turnRevisions.set(id, revision)
    const captured = {
      schema: 'velaros/agent-lab-observed-turn@1',
      sessionId: input.sessionId,
      capturedAt: Date.now(),
      turnIndex: turnSequence - 1,
      turnId: id,
      revision,
      context: turnContext,
      contextScope: isLatestTurn ? 'capture-time-latest' : 'historical-stable',
      turn,
    }
    await writeJsonAtomic(
      join(
        sessionRoot,
        'turns',
        `${String(turnSequence).padStart(4, '0')}-${safeSegment(id)}-${revision.slice(0, 12)}.json`
      ),
      captured
    )
    await appendFile(join(input.output, 'timeline.ndjson'), `${JSON.stringify(captured)}\n`, 'utf8')
  }
  // legacy turnContexts 在同一会话的多次执行间会复用 turn=1..N；span 旁账本以 runId
  // 区分执行，逐轮补一份不会碰撞的外部档案，保证中止后续跑也不丢轮次。
  for (const [index, spanTurn] of executionSpanTurns(debug).entries()) {
    const runId = string(spanTurn.runId) ?? 'unknown-run'
    const sequence = number(spanTurn.turn) ?? index + 1
    const id = `${runId}-turn-${sequence}`
    const revision = createHash('sha256').update(JSON.stringify(spanTurn)).digest('hex')
    const revisionKey = `span:${id}`
    if (input.turnRevisions.get(revisionKey) === revision) continue
    input.turnRevisions.set(revisionKey, revision)
    const captured = {
      schema: 'velaros/agent-lab-observed-execution-turn@1',
      sessionId: input.sessionId,
      capturedAt: Date.now(),
      runId,
      turn: sequence,
      revision,
      span: spanTurn,
    }
    await writeJsonAtomic(
      join(
        sessionRoot,
        'execution-turns',
        `${String(index + 1).padStart(4, '0')}-${safeSegment(id)}-${revision.slice(0, 12)}.json`
      ),
      captured
    )
    await appendFile(join(input.output, 'timeline.ndjson'), `${JSON.stringify(captured)}\n`, 'utf8')
  }
  const executionIssues = await readDesktopExecutionIssueSummary(input.sessionId)
  const analysis = analyzeObservation(input.sessionId, status, debug, executionIssues)
  await writeJsonAtomic(join(sessionRoot, 'analysis.json'), analysis)
  return analysis
}

export async function observeAgentLab(input: {
  readonly sessionId?: string
  readonly activePath?: string
  readonly output: string
  readonly follow: boolean
  readonly intervalMs?: number
  readonly warnAfterMs?: number
  readonly client?: VelarHooksClient
}): Promise<void> {
  if (!input.sessionId && !input.activePath) {
    throw new Error('Observation requires a session id or active-run file')
  }
  const output = resolve(input.output)
  await mkdir(output, { recursive: true })
  const client = input.client ?? new VelarHooksClient({ source: 'agent-lab-external-observer' })
  const revisionsBySession = new Map<string, Map<string, string>>()
  const cumulativeBySession = new Map<string, ObservationAnalysis>()
  const progressBySession = new Map<string, ObservationProgress>()
  let previousSignature = ''
  let previousActiveSignature = ''
  for (;;) {
    const active = input.activePath ? await readActiveScenarioRun(input.activePath) : null
    if (active) {
      await writeJsonAtomic(join(output, 'active-run.json'), active)
      const activeSignature = JSON.stringify({
        taskId: active.taskId,
        sessionId: active.sessionId,
        workspaceRoot: active.workspaceRoot,
        status: active.status,
        completed: active.completed,
      })
      if (activeSignature !== previousActiveSignature) {
        await appendFile(join(output, 'active-timeline.ndjson'), `${JSON.stringify(active)}\n`, 'utf8')
        previousActiveSignature = activeSignature
      }
    }
    const sessionId = input.sessionId ?? active?.sessionId ?? null
    if (sessionId) {
      const turnRevisions = revisionsBySession.get(sessionId) ?? new Map<string, string>()
      revisionsBySession.set(sessionId, turnRevisions)
      const current = await captureSession({ client, sessionId, output, turnRevisions })
      const previous = cumulativeBySession.get(sessionId)
      const analysis: ObservationAnalysis = previous
        ? {
            ...current,
            turns: Math.max(previous.turns, current.turns),
            toolCalls: Math.max(previous.toolCalls, current.toolCalls),
            toolErrors: Math.max(previous.toolErrors, current.toolErrors),
            repeatedCalls: Math.max(previous.repeatedCalls, current.repeatedCalls),
            nativeRuns: Math.max(previous.nativeRuns, current.nativeRuns),
            nativeRunErrors: Math.max(previous.nativeRunErrors, current.nativeRunErrors),
            modelRequests: Math.max(previous.modelRequests, current.modelRequests),
            modelRequestErrors: Math.max(previous.modelRequestErrors, current.modelRequestErrors),
            modelStreamStalls: Math.max(previous.modelStreamStalls, current.modelStreamStalls),
            executionErrorCodes: Object.fromEntries(
              [...new Set([
                ...Object.keys(previous.executionErrorCodes),
                ...Object.keys(current.executionErrorCodes),
              ])].map((code) => [
                code,
                Math.max(
                  previous.executionErrorCodes[code] ?? 0,
                  current.executionErrorCodes[code] ?? 0
                ),
              ])),
            contextEpochs: Math.max(previous.contextEpochs, current.contextEpochs),
            contextCompactions: Math.max(
              previous.contextCompactions,
              current.contextCompactions
            ),
            contextTokensSaved: Math.max(
              previous.contextTokensSaved,
              current.contextTokensSaved
            ),
            peakContextPercent:
              previous.peakContextPercent === null
                ? current.peakContextPercent
                : current.peakContextPercent === null
                  ? previous.peakContextPercent
                  : Math.max(previous.peakContextPercent, current.peakContextPercent),
          }
        : current
      const progressSignature = JSON.stringify({
        turns: analysis.turns,
        toolCalls: analysis.toolCalls,
        toolErrors: analysis.toolErrors,
        modelRequests: analysis.modelRequests,
        modelRequestErrors: analysis.modelRequestErrors,
        contextEpochs: analysis.contextEpochs,
        // 过滤估算器的百分位微小漂移；至少增长 0.1% 才算内容侧进展。
        contextPercentBucket:
          analysis.contextPercent === null
            ? null
            : Math.floor(analysis.contextPercent * 10) / 10,
        running: analysis.running,
      })
      const previousProgress = progressBySession.get(sessionId)
      const progress =
        previousProgress?.signature === progressSignature
          ? previousProgress
          : { signature: progressSignature, at: Date.now() }
      progressBySession.set(sessionId, progress)
      const noProgressMs = Math.max(0, Date.now() - progress.at)
      const recommendation = recommendExternalObservationAction(
        { ...analysis, noProgressMs },
        Math.max(1_000, input.warnAfterMs ?? 120_000)
      )
      const supervisedAnalysis: ObservationAnalysis = {
        ...analysis,
        noProgressMs,
        ...recommendation,
      }
      cumulativeBySession.set(sessionId, supervisedAnalysis)
      await writeJsonAtomic(
        join(output, safeSegment(sessionId), 'analysis.json'),
        supervisedAnalysis
      )
      const signature = JSON.stringify({ ...supervisedAnalysis, capturedAt: 0 })
      if (signature !== previousSignature) {
        process.stdout.write(`${JSON.stringify({ kind: 'external-observation', ...supervisedAnalysis })}\n`)
        previousSignature = signature
      }
    }
    if (!input.follow) return
    if (active && (active.status === 'finished' || active.status === 'failed')) return
    await delay(Math.max(1_000, input.intervalMs ?? 5_000))
  }
}

export async function abortObservedAgentLabSession(input: {
  readonly sessionId: string
  readonly reason: string
  readonly client?: VelarHooksClient
}): Promise<void> {
  const client = input.client ?? new VelarHooksClient({ source: 'agent-lab-external-observer' })
  const response = await client.command({
    kind: 'abort_session',
    sessionId: input.sessionId,
    reason: input.reason,
  })
  if (!response.ok) throw new Error(`Failed to abort observed session: ${JSON.stringify(response.error)}`)
}

/**
 * Resolve a supervised abort target without racing a sample handoff.
 *
 * An active-file target can change between observation and the abort command, so callers must
 * carry the session id they actually inspected. A direct session abort remains unambiguous.
 */
export function resolveObservedAbortSession(input: {
  readonly sessionId?: string | null
  readonly activeSessionId?: string | null
  readonly activePathProvided: boolean
}): string {
  const sessionId = input.sessionId?.trim() || null
  const activeSessionId = input.activeSessionId?.trim() || null
  if (!input.activePathProvided) {
    if (!sessionId) throw new Error('abort requires --session or an active --active file')
    return sessionId
  }
  if (!sessionId) {
    throw new Error('abort with --active also requires --session as the observed-session guard')
  }
  if (!activeSessionId) throw new Error('active scenario file does not contain a sessionId')
  if (activeSessionId !== sessionId) {
    throw new Error(
      `active session changed before abort: expected ${sessionId}, current ${activeSessionId}`
    )
  }
  return sessionId
}
