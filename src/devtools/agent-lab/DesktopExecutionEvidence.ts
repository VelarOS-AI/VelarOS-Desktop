// 用途：从 Desktop 执行旁账本读取一次原生会话的真实终态与具体模型，供 Driver 和 Verifier 共用。
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

interface LedgerRecord {
  readonly [key: string]: unknown
}

export interface DesktopExecutionEvidence {
  readonly runId: string
  readonly status: 'ok' | 'error' | 'aborted' | 'unknown'
  readonly provider: string | null
  readonly model: string | null
  readonly errorCode: string | null
  readonly errorMessage: string | null
  readonly startedAt: number
  readonly endedAt: number
}

export interface DesktopExecutionIssueSummary {
  readonly nativeRuns: number
  readonly nativeRunErrors: number
  readonly modelRequests: number
  readonly modelRequestErrors: number
  readonly modelStreamStalls: number
  readonly toolExecutions: number
  readonly toolExecutionErrors: number
  readonly errorCodes: Readonly<Record<string, number>>
}

export interface DesktopExecutionToolEvidence {
  readonly id: string
  readonly runId: string
  readonly toolCallId: string
  readonly toolName: string
  readonly status: 'ok' | 'error' | 'aborted' | 'unknown'
  readonly errorCode: string | null
  readonly startedAt: number
  readonly endedAt: number
}

function record(value: unknown): LedgerRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as LedgerRecord)
    : null
}

function string(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function status(value: unknown): DesktopExecutionEvidence['status'] {
  return value === 'ok' || value === 'error' || value === 'aborted' ? value : 'unknown'
}

function storageSessionDirectoryName(sessionId: string): string {
  return (
    sessionId
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/gu, '-')
      .replace(/^[.-]+|[.-]+$/gu, '') || 'session'
  )
}

function chatStorageRoot(override?: string): string {
  return resolve(
    override ??
      process.env.VELAR_AGENT_LAB_CHAT_STORAGE ??
      join(DesktopRoot, '.velaros/data/storage/chat')
  )
}

async function readLedgerValues(
  sessionId: string,
  storageRoot?: string
): Promise<LedgerRecord[]> {
  const path = join(
    chatStorageRoot(storageRoot),
    'execution-spans',
    `${storageSessionDirectoryName(sessionId)}.jsonl`
  )
  const source = await readFile(path, 'utf8').catch(() => '')
  if (!source) return []
  return source
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        const value = record(JSON.parse(line))
        return value ? [value] : []
      } catch {
        return []
      }
    })
}

export async function readDesktopExecutionEvidence(
  sessionId: string,
  storageRoot?: string
): Promise<DesktopExecutionEvidence | null> {
  const values = await readLedgerValues(sessionId, storageRoot)
  if (values.length === 0) return null
  const run = values
    .filter((value) => value.category === 'run' && string(value.runId))
    .sort((left, right) => number(right.endedAt) - number(left.endedAt))[0]
  const runId = string(run?.runId)
  if (!run || !runId) return null

  const model = values
    .filter((value) => value.runId === runId && value.category === 'model')
    .sort((left, right) => number(right.endedAt) - number(left.endedAt))
    .find((value) => string(value.model))

  return {
    runId,
    status: status(run.status),
    provider: string(model?.provider),
    model: string(model?.model),
    errorCode: string(model?.errorCode),
    errorMessage: string(model?.errorMessage),
    startedAt: number(run.startedAt),
    endedAt: number(run.endedAt),
  }
}

export async function readDesktopExecutionIssueSummary(
  sessionId: string,
  storageRoot?: string
): Promise<DesktopExecutionIssueSummary> {
  const values = await readLedgerValues(sessionId, storageRoot)
  const runs = values.filter((value) => value.category === 'run')
  const models = values.filter((value) => value.category === 'model')
  const toolExecutions = values.filter((value) => value.category === 'tool')
  const errorCodes = [...runs, ...models, ...toolExecutions].reduce<Record<string, number>>((counts, value) => {
    const code = string(value.errorCode)
    if (code) counts[code] = (counts[code] ?? 0) + 1
    return counts
  }, {})
  return {
    nativeRuns: runs.length,
    nativeRunErrors: runs.filter((value) => value.status === 'error' || value.status === 'aborted')
      .length,
    modelRequests: models.length,
    modelRequestErrors: models.filter(
      (value) => value.status === 'error' || value.status === 'aborted'
    ).length,
    modelStreamStalls: models.filter((value) => value.errorCode === 'MODEL_STREAM_STALLED')
      .length,
    toolExecutions: toolExecutions.length,
    toolExecutionErrors: toolExecutions.filter(
      (value) => value.status === 'error' || value.status === 'aborted'
    ).length,
    errorCodes,
  }
}

export async function readDesktopExecutionToolEvidence(
  sessionId: string,
  storageRoot?: string
): Promise<DesktopExecutionToolEvidence[]> {
  const values = await readLedgerValues(sessionId, storageRoot)
  const tools = values.filter((value) => value.category === 'tool')
  const unique = new Map<string, DesktopExecutionToolEvidence>()
  for (const [index, value] of tools.entries()) {
    const runId = string(value.runId) ?? 'unknown-run'
    const toolCallId = string(value.toolCallId) ?? string(value.spanId) ?? `tool-${index + 1}`
    const toolName = string(value.toolName) ?? string(value.name)
    if (!toolName) continue
    const id = `${runId}:${toolCallId}`
    unique.set(id, {
      id,
      runId,
      toolCallId,
      toolName,
      status: status(value.status),
      errorCode: string(value.errorCode),
      startedAt: number(value.startedAt),
      endedAt: number(value.endedAt),
    })
  }
  return [...unique.values()]
}
