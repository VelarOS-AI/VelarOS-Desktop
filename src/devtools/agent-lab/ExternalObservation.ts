// 用途：给 Agent Lab 进程外的监督者持续暴露每轮上下文、工具链、决策与安全终止入口。
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { VelarHooksClient } from '@velaros-ai/agent-lab/drivers'
import type { JsonValue } from '@velaros-ai/agent-lab/protocol'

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
  readonly contextEpochs: number
  readonly contextPercent: number | null
  readonly running: boolean | null
  readonly awaitingInput: boolean
  readonly awaitingConfirmation: boolean
  readonly finishReasons: readonly string[]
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

function toolParts(turn: Record<string, unknown>): Array<Record<string, unknown>> {
  return values(turn.messages).flatMap((message) =>
    values(record(message)?.content).flatMap((part) => {
      const item = record(part)
      return item?.type === 'tool-call' || item?.type === 'tool-result' ? [item] : []
    })
  )
}

function turnId(turn: Record<string, unknown>, index: number): string {
  return (
    string(turn.id) ??
    `turn-${index}-${createHash('sha256').update(JSON.stringify(turn)).digest('hex').slice(0, 12)}`
  )
}

function toolCallSignature(part: Record<string, unknown>): string | null {
  if (part.type !== 'tool-call') return null
  const name = string(part.toolName) ?? string(part.tool) ?? 'unknown'
  return `${name}:${JSON.stringify(part.input ?? part.args ?? null)}`
}

function partIsError(part: Record<string, unknown>): boolean {
  if (part.type !== 'tool-result') return false
  if (part.isError === true) return true
  const output = record(part.output ?? part.result)
  return output?.isError === true || output?.type === 'error' || output?.type === 'error-text'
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

function analyzeObservation(
  sessionId: string,
  status: unknown,
  debug: unknown
): ObservationAnalysis {
  const runtime = record(status)
  const turns = debugTurns(debug)
  const parts = turns.flatMap(toolParts)
  const signatures = parts.flatMap((part) => {
    const signature = toolCallSignature(part)
    return signature ? [signature] : []
  })
  const context = record(record(debug)?.context)
  const residency = values(context?.residencyLedger)
  const contextTokens = number(runtime?.contextTokens)
  const contextWindow = number(runtime?.contextWindow)
  return {
    schema: 'velaros/agent-lab-external-observation@1',
    sessionId,
    capturedAt: Date.now(),
    turns: turns.length,
    toolCalls: signatures.length,
    toolErrors: parts.filter(partIsError).length,
    repeatedCalls: signatures.filter(
      (signature, index) => signatures.indexOf(signature) !== index
    ).length,
    contextEpochs: residency.length,
    contextPercent:
      number(runtime?.contextPercent) ??
      (contextTokens !== null && contextWindow !== null && contextWindow > 0
        ? (contextTokens / contextWindow) * 100
        : null),
    running: boolean(runtime?.running),
    awaitingInput: runtime?.hasPendingInput === true,
    awaitingConfirmation: runtime?.hasPendingConfirmation === true,
    finishReasons: finishReasons(turns),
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
  readonly seenTurns: Set<string>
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
    if (input.seenTurns.has(id)) continue
    input.seenTurns.add(id)
    const captured = {
      schema: 'velaros/agent-lab-observed-turn@1',
      sessionId: input.sessionId,
      capturedAt: Date.now(),
      turnIndex: index,
      turnId: id,
      context,
      turn,
    }
    await writeJsonAtomic(
      join(sessionRoot, 'turns', `${String(index + 1).padStart(4, '0')}-${safeSegment(id)}.json`),
      captured
    )
    await appendFile(join(input.output, 'timeline.ndjson'), `${JSON.stringify(captured)}\n`, 'utf8')
  }
  const analysis = analyzeObservation(input.sessionId, status, debug)
  await writeJsonAtomic(join(sessionRoot, 'analysis.json'), analysis)
  return analysis
}

export async function observeAgentLab(input: {
  readonly sessionId?: string
  readonly activePath?: string
  readonly output: string
  readonly follow: boolean
  readonly intervalMs?: number
  readonly client?: VelarHooksClient
}): Promise<void> {
  if (!input.sessionId && !input.activePath) {
    throw new Error('Observation requires a session id or active-run file')
  }
  const output = resolve(input.output)
  await mkdir(output, { recursive: true })
  const client = input.client ?? new VelarHooksClient({ source: 'agent-lab-external-observer' })
  const seenBySession = new Map<string, Set<string>>()
  let previousSignature = ''
  for (;;) {
    const active = input.activePath ? await readActiveScenarioRun(input.activePath) : null
    const sessionId = input.sessionId ?? active?.sessionId ?? null
    if (sessionId) {
      const seenTurns = seenBySession.get(sessionId) ?? new Set<string>()
      seenBySession.set(sessionId, seenTurns)
      const analysis = await captureSession({ client, sessionId, output, seenTurns })
      const signature = JSON.stringify({ ...analysis, capturedAt: 0 })
      if (signature !== previousSignature) {
        process.stdout.write(`${JSON.stringify({ kind: 'external-observation', ...analysis })}\n`)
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
