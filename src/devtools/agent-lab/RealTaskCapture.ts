// 用途：把 Desktop 已真实执行的会话、span、验收和用户反馈组装为可审计任务记录。
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type {
  RealTaskAcceptanceContract,
  RealTaskArtifact,
  RealTaskRecord,
  RealTaskSpan,
} from '@velaros-ai/agent-lab/workload'
import { parseRealTaskRecord } from '@velaros-ai/agent-lab/workload'

import { evaluateAcceptance } from './RealTaskAcceptance'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

interface RecordValue {
  readonly [key: string]: unknown
}

interface CapturedMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly timestamp: number
  readonly text: string
}

export interface CaptureRealTaskInput {
  readonly sessionId: string
  readonly runId?: string
  readonly acceptance?: readonly RealTaskAcceptanceContract[]
  readonly feedback?: RealTaskRecord['evidence']['userFeedback']
  readonly includeContent?: boolean
  readonly storageRoot?: string
  readonly capturedAt?: number
}

function record(value: unknown): RecordValue | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function storageSessionDirectoryName(sessionId: string): string {
  const sanitized = sessionId
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^[.-]+|[.-]+$/gu, '')
  return sanitized || `session-${createHash('sha1').update(sessionId).digest('hex').slice(0, 12)}`
}

function chatStorageRoot(input?: string): string {
  return resolve(
    input ??
      process.env.VELAR_AGENT_LAB_CHAT_STORAGE ??
      join(DesktopRoot, '.velaros/data/storage/chat')
  )
}

async function json(path: string): Promise<RecordValue | null> {
  return readFile(path, 'utf8')
    .then((value) => record(JSON.parse(value)))
    .catch(() => null)
}

async function jsonLines(path: string): Promise<readonly RecordValue[]> {
  const source = await readFile(path, 'utf8')
  return source
    .split('\n')
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        const value = record(JSON.parse(line))
        if (!value) throw new Error('line is not an object')
        return value
      } catch (error) {
        throw new Error(
          `Invalid execution span at ${path}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error }
        )
      }
    })
}

function normalizedStatus(value: unknown): RealTaskSpan['status'] {
  return value === 'ok' || value === 'error' || value === 'aborted' ? value : 'unknown'
}

export function isMutationFromToolContract(
  effectKind: string | null,
  toolName: string | null,
  category: string | null
): boolean {
  // 内置/插件工具以 owner 声明的 capability effect 为权威；类别和名字都不能可靠代表副作用。
  if (effectKind) return effectKind.trim().toLowerCase() !== 'read'

  // 外部执行器可能没有 VelarOS 工具契约，只对这类未知来源保留保守推断。
  if (category === 'project-changes' || category === 'computer-control') return true
  if (!toolName) return false
  return /(?:apply_patch|edit|replace|write|move|delete|create|install|command_execution)/i.test(
    toolName
  )
}

function normalizeSpan(value: RecordValue): RealTaskSpan {
  const categoryValue = text(value.category)
  const category: RealTaskSpan['category'] = [
    'run',
    'turn',
    'model',
    'tool',
    'capability',
    'policy',
  ].includes(categoryValue ?? '')
    ? (categoryValue as RealTaskSpan['category'])
    : 'other'
  const metrics = record(value.metrics)
  const toolName = text(value.toolName)
  const toolCategoryId = text(value.toolCategoryId)
  const toolEffectKind = text(value.toolEffectKind)
  return {
    id: text(value.spanId) ?? createHash('sha1').update(JSON.stringify(value)).digest('hex'),
    category,
    status: normalizedStatus(value.status),
    name: text(value.name) ?? category,
    startedAt: number(value.startedAt) ?? 0,
    endedAt: number(value.endedAt) ?? number(value.startedAt) ?? 0,
    toolCallId: text(value.toolCallId),
    toolName,
    toolCategoryId,
    toolEffectKind,
    errorCode: text(value.errorCode),
    provider: text(value.provider),
    model: text(value.model),
    mutation:
      category === 'tool' && isMutationFromToolContract(toolEffectKind, toolName, toolCategoryId),
    metrics: {
      latencyMs: number(metrics?.latencyMs),
      tokensIn: number(metrics?.tokensIn),
      tokensOut: number(metrics?.tokensOut),
      costUsd: number(metrics?.costUsd),
    },
  }
}

async function collectJsonFiles(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(root, entry.name)
      if (entry.isDirectory()) return collectJsonFiles(path)
      return entry.isFile() && entry.name.endsWith('.json') ? [path] : []
    })
  )
  return nested.flat()
}

function messageText(value: RecordValue): string {
  const blocks = Array.isArray(value.blocks) ? value.blocks : []
  return blocks
    .map((blockValue) => {
      const block = record(blockValue)
      return block && block.type === 'text' ? (text(block.text) ?? '') : ''
    })
    .filter(Boolean)
    .join('\n')
    .trim()
}

async function readSession(
  root: string,
  sessionId: string
): Promise<{
  readonly manifest: RecordValue | null
  readonly messages: readonly CapturedMessage[]
}> {
  const sessionRoot = join(root, 'sessions', storageSessionDirectoryName(sessionId), 'archive')
  const manifest = await json(join(sessionRoot, 'manifest.json'))
  const activeTimelineKey = text(manifest?.activeTimelineKey)
  if (!manifest || !activeTimelineKey) return { manifest, messages: [] }
  const files = await collectJsonFiles(join(sessionRoot, 'messages'))
  const messages: CapturedMessage[] = []
  for (const path of files) {
    const chunk = await json(path)
    if (!chunk || chunk.timelineKey !== activeTimelineKey || !Array.isArray(chunk.messages))
      continue
    for (const messageValue of chunk.messages) {
      const message = record(messageValue)
      if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue
      messages.push({
        id: text(message.id) ?? `message-${messages.length + 1}`,
        role: message.role,
        timestamp: number(message.timestamp) ?? 0,
        text: messageText(message),
      })
    }
  }
  messages.sort((left, right) => left.timestamp - right.timestamp)
  return { manifest, messages }
}

async function resolveExecutor(
  root: string,
  sessionId: string,
  spans: readonly RealTaskSpan[]
): Promise<RealTaskRecord['executor']> {
  const modelSpan = [...spans].reverse().find((span) => span.category === 'model')
  const turnModel = [...spans].reverse().find((span) => span.category === 'turn')?.model ?? null
  if (modelSpan)
    return {
      executorId: 'velar-internal',
      provider: modelSpan.provider,
      model: modelSpan.model,
      reasoningProfile: null,
    }
  const registry = await json(join(root, 'folders.json'))
  const folders = Array.isArray(registry?.folders) ? registry.folders : []
  for (const folderValue of folders) {
    const folder = record(folderValue)
    const members = Array.isArray(folder?.memberSessionIds) ? folder.memberSessionIds : []
    if (!members.includes(sessionId)) continue
    const bindings = Array.isArray(folder?.memberExecutionBindings)
      ? folder.memberExecutionBindings
      : []
    const binding = record(
      bindings.find((value) => text(record(value)?.memberSessionId) === sessionId)
    )
    const engineId = text(binding?.engineId)
    if (engineId)
      return {
        executorId: engineId,
        provider: engineId,
        model: turnModel,
        reasoningProfile: null,
      }
  }
  return {
    executorId: 'unknown',
    provider: null,
    model: turnModel,
    reasoningProfile: null,
  }
}

function taskSource(sessionId: string): RealTaskRecord['task']['source'] {
  if (/^(?:scheduled|schedule|task)-/i.test(sessionId)) return 'scheduled'
  if (/^hook-/i.test(sessionId)) return 'hook'
  if (/^(?:agent-lab|lab)-/i.test(sessionId)) return 'replay'
  return 'user'
}

async function collectArtifacts(
  contracts: readonly RealTaskAcceptanceContract[],
  workspaceRoot: string | null
): Promise<readonly RealTaskArtifact[]> {
  if (!workspaceRoot) return []
  const artifacts: RealTaskArtifact[] = []
  for (const contract of contracts) {
    if (contract.kind !== 'file' && contract.kind !== 'artifact') continue
    const path = text(contract.parameters.path)
    if (!path) continue
    const target = resolve(workspaceRoot, path)
    const relation = relative(resolve(workspaceRoot), target)
    if (!relation || relation.startsWith('..') || isAbsolute(relation)) continue
    const stat = await lstat(target).catch(() => null)
    if (!stat?.isFile()) continue
    const content = await readFile(target)
    artifacts.push({
      id: contract.id,
      kind: contract.kind,
      path,
      sha256: createHash('sha256').update(content).digest('hex'),
      sizeBytes: stat.size,
      provenance: 'verifier',
    })
  }
  return artifacts
}

async function resolveTaskWorkspaceRoot(
  storageRoot: string,
  sessionId: string,
  sessionData: RecordValue | null
): Promise<string | null> {
  const declaredRoot = text(sessionData?.rootPath) ?? text(sessionData?.workspaceSourceRoot)
  if (declaredRoot) return declaredRoot

  // System 会话没有用户项目根，但工具真实执行在每会话隔离的 scratch workspace 中。
  // 只有声明空间确为 system 且目录真实存在时才把它交给验收器；project 继续只认用户根，
  // browser 继续只认站点工作区，避免评测器凭目录形状跨越产品作用域。
  if (text(sessionData?.space) !== 'system') return null
  const scratchRoot = join(
    storageRoot,
    'sessions',
    storageSessionDirectoryName(sessionId),
    'workspace'
  )
  const stat = await lstat(scratchRoot).catch(() => null)
  return stat?.isDirectory() ? scratchRoot : null
}

export async function captureRealTaskRecord(input: CaptureRealTaskInput): Promise<RealTaskRecord> {
  const root = chatStorageRoot(input.storageRoot)
  const spanPath = join(
    root,
    'execution-spans',
    `${storageSessionDirectoryName(input.sessionId)}.jsonl`
  )
  const values = await jsonLines(spanPath)
  const runIds = new Map<string, { readonly values: RecordValue[]; latest: number }>()
  for (const value of values) {
    const runId = text(value.runId)
    if (!runId) continue
    const group = runIds.get(runId) ?? { values: [], latest: 0 }
    group.values.push(value)
    group.latest = Math.max(group.latest, number(value.endedAt) ?? 0)
    runIds.set(runId, group)
  }
  const selectedRunId =
    input.runId ??
    [...runIds.entries()].sort((left, right) => right[1].latest - left[1].latest)[0]?.[0]
  const selected = selectedRunId ? runIds.get(selectedRunId) : null
  if (!selectedRunId || !selected) {
    throw new Error(`No completed execution run was found for session ${input.sessionId}`)
  }
  const spans = selected.values
    .map(normalizeSpan)
    .sort((left, right) => left.startedAt - right.startedAt)
  const runValue = selected.values.find((value) => value.category === 'run') ?? null
  const runSpan = runValue ? normalizeSpan(runValue) : null
  const startedAt = Math.min(...spans.map((span) => span.startedAt))
  const finishedAt = Math.max(...spans.map((span) => span.endedAt))
  const rootInputId = text(runValue?.rootInputId)
  const session = await readSession(root, input.sessionId)
  const sessionData = record(session.manifest?.session)
  const workspaceRoot = await resolveTaskWorkspaceRoot(root, input.sessionId, sessionData)
  const triggeringUser =
    session.messages.find((message) => message.id === rootInputId) ??
    [...session.messages]
      .reverse()
      .find((message) => message.role === 'user' && message.timestamp <= startedAt)
  const finalAssistant = [...session.messages]
    .reverse()
    .find(
      (message) =>
        message.role === 'assistant' &&
        message.timestamp >= (triggeringUser?.timestamp ?? startedAt) &&
        message.timestamp <= finishedAt + 60_000
    )
  const terminalStatus = runSpan?.status ?? 'unknown'
  const contracts = input.acceptance ?? []
  const assertions = await evaluateAcceptance(contracts, {
    workspaceRoot,
    finalAnswer: finalAssistant?.text ?? null,
    terminalStatus,
    userFeedback: input.feedback ?? null,
    spans,
    storageRoot: dirname(root),
  })
  const observationGaps: string[] = []
  if (!runSpan) observationGaps.push('run span is missing; terminal status is inferred as unknown')
  if (!session.manifest) observationGaps.push('session manifest is missing')
  if (!rootInputId) observationGaps.push('root input id is missing on the run span')
  if (spans.every((span) => span.category !== 'model')) {
    observationGaps.push('model usage is not observable for this executor')
  }
  const includeContent = input.includeContent ?? false
  return parseRealTaskRecord({
    schema: 'agent-lab/real-task@1',
    id: `${storageSessionDirectoryName(input.sessionId)}--${selectedRunId}`,
    capturedAt: input.capturedAt ?? Date.now(),
    task: {
      sessionId: input.sessionId,
      runId: selectedRunId,
      rootInputId,
      source: taskSource(input.sessionId),
      surface: text(sessionData?.space) ?? 'system',
      title: text(sessionData?.title) ?? `真实任务 ${input.sessionId}`,
      prompt: includeContent ? (triggeringUser?.text ?? null) : null,
      workspaceRoot,
      startedAt,
      finishedAt,
      terminalStatus,
    },
    executor: await resolveExecutor(root, input.sessionId, spans),
    privacy: {
      classification: 'local-only',
      containsPrompt: includeContent && !!triggeringUser?.text,
      containsAnswer: includeContent && !!finalAssistant?.text,
      containsPaths: !!workspaceRoot,
    },
    evidence: {
      spans,
      assertions,
      artifacts: await collectArtifacts(contracts, workspaceRoot),
      finalAnswer: includeContent ? (finalAssistant?.text ?? null) : null,
      userFeedback: input.feedback ?? null,
      observationGaps,
    },
  })
}

export function defaultRealTaskOutput(record: RealTaskRecord): string {
  return resolve(DesktopRoot, 'artifacts/agent-lab/real-tasks', record.id)
}
