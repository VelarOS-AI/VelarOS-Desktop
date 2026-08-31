// 用途：以任务作者声明的确定性验收契约和 Desktop 自身持久化状态判定复跑结果。
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type {
  JsonObject,
  VerificationContext,
  VerificationOutcome,
  Verifier,
} from '@velaros-ai/agent-lab/protocol'
import { VerifierRegistry } from '@velaros-ai/agent-lab/runner'
import {
  RealTaskAcceptanceContractSchema,
  type RealTaskRecord,
} from '@velaros-ai/agent-lab/workload'

import {
  readDesktopExecutionEvidence,
  readDesktopExecutionToolEvidence,
} from './DesktopExecutionEvidence'
import { evaluateAcceptance, observedToolCall } from './RealTaskAcceptance'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

interface RecordValue {
  readonly [key: string]: unknown
}

function record(value: unknown): RecordValue | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : null
}

interface AssistantTranscriptBlock {
  readonly role: string
  readonly kind: string
  readonly messageId: string
  readonly text?: string | null
}

export function lastAssistantVisibleText(
  transcript: readonly AssistantTranscriptBlock[]
): string | null {
  const last = [...transcript]
    .reverse()
    .find((block) => block.role === 'assistant' && block.kind === 'text')
  if (!last) return null
  return transcript
    .filter(
      (block) =>
        block.role === 'assistant' && block.messageId === last.messageId && block.kind === 'text'
    )
    .map((block) => block.text ?? '')
    .join('\n')
    .trim()
}

function observedSpans(context: VerificationContext): RealTaskRecord['evidence']['spans'] {
  return context.observation.turns.flatMap((turn) =>
    turn.toolCalls.map((call) => ({
      id: call.id,
      category: 'tool' as const,
      status: call.isError ? ('error' as const) : ('ok' as const),
      name: call.name,
      startedAt: call.startedAt ?? 0,
      endedAt: call.finishedAt ?? call.startedAt ?? 0,
      toolCallId: call.id,
      toolName: call.name,
      toolCategoryId: null,
      toolEffectKind: null,
      errorCode: call.isError ? 'TOOL_FAILED' : null,
      provider: null,
      model: null,
      mutation: /(?:apply_patch|edit|replace|write|move|delete|create|install)/i.test(call.name),
      metrics: {
        latencyMs:
          call.startedAt === null || call.finishedAt === null
            ? null
            : Math.max(0, call.finishedAt - call.startedAt),
        tokensIn: null,
        tokensOut: null,
        costUsd: null,
      },
    }))
  )
}

function contracts(parameters: JsonObject) {
  const values = Array.isArray(parameters.contracts) ? parameters.contracts : []
  return values.map((value) => RealTaskAcceptanceContractSchema.parse(value))
}

function executionEvidenceJson(
  execution: NonNullable<Awaited<ReturnType<typeof readDesktopExecutionEvidence>>>
): JsonObject {
  return {
    runId: execution.runId,
    status: execution.status,
    provider: execution.provider,
    model: execution.model,
    startedAt: execution.startedAt,
    endedAt: execution.endedAt,
  }
}

export const desktopRealTaskAcceptanceVerifier: Verifier = async (context) => {
  const sessionId = context.session.externalId ?? context.session.id
  const [execution, executionTools] = await Promise.all([
    readDesktopExecutionEvidence(sessionId),
    readDesktopExecutionToolEvidence(sessionId),
  ])
  const ledgerSpans: RealTaskRecord['evidence']['spans'] = executionTools.map((tool) => ({
    id: tool.id,
    category: 'tool',
    status: tool.status,
    name: tool.toolName,
    startedAt: tool.startedAt,
    endedAt: tool.endedAt,
    toolCallId: tool.toolCallId,
    toolName: tool.toolName,
    toolCategoryId: null,
    toolEffectKind: null,
    errorCode: tool.errorCode,
    provider: null,
    model: null,
    mutation: /(?:apply_patch|edit|replace|write|move|delete|create|install)/i.test(tool.toolName),
    metrics: {
      latencyMs: Math.max(0, tool.endedAt - tool.startedAt),
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
    },
  }))
  const assertions = await evaluateAcceptance(contracts(context.criterion.parameters), {
    sessionId,
    workspaceRoot: context.workspaceRoot,
    finalAnswer: lastAssistantVisibleText(context.observation.transcript),
    terminalStatus: execution?.status ?? 'unknown',
    userFeedback: null,
    spans: [...observedSpans(context), ...ledgerSpans],
    toolCalls: context.observation.turns.flatMap((turn) => turn.toolCalls.map(observedToolCall)),
    storageRoot: resolve(
      process.env.VELAR_AGENT_LAB_STORAGE_ROOT ?? join(DesktopRoot, '.velaros/data/storage')
    ),
  })
  const failed = assertions.filter((item) => item.outcome === 'fail')
  const unknown = assertions.filter((item) => item.outcome === 'unknown')
  const evidence = {
    assertions: assertions.map((item) => ({
      id: item.id,
      kind: item.kind,
      outcome: item.outcome,
      detail: item.detail,
    })),
  }
  if (failed.length > 0)
    return {
      kind: 'fail',
      credit: 0,
      failureClass: 'output-contract',
      reason: failed.map((item) => `${item.id}: ${item.detail}`).join('; '),
      evidence,
    }
  if (unknown.length > 0)
    return {
      kind: 'void',
      cause: 'verifier-unavailable',
      detail: unknown.map((item) => `${item.id}: ${item.detail}`).join('; '),
      evidence,
    }
  return { kind: 'pass', credit: 1, evidence }
}

export const desktopExecutionTerminalVerifier: Verifier = async (context) => {
  const sessionId = context.session.externalId ?? context.session.id
  const execution = await readDesktopExecutionEvidence(sessionId)
  if (!execution)
    return {
      kind: 'void',
      cause: 'artifact-collection-failed',
      detail: `execution ledger is unavailable for ${sessionId}`,
      evidence: { sessionId },
    }
  if (execution.status === 'ok')
    return {
      kind: 'pass',
      credit: 1,
      evidence: executionEvidenceJson(execution),
    }
  return {
    kind: 'fail',
    credit: 0,
    failureClass: 'execution-alignment',
    reason: `Desktop native execution ended with status ${execution.status}`,
    evidence: executionEvidenceJson(execution),
  }
}

async function json(path: string): Promise<RecordValue | null> {
  return readFile(path, 'utf8')
    .then((source) => record(JSON.parse(source)))
    .catch(() => null)
}

function storageSessionDirectoryName(sessionId: string): string {
  const sanitized = sessionId
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^[.-]+|[.-]+$/gu, '')
  return sanitized || `session-${createHash('sha1').update(sessionId).digest('hex').slice(0, 12)}`
}

export async function desktopStorageIntegrityVerifier(
  context: VerificationContext
): Promise<VerificationOutcome> {
  const root = resolve(
    process.env.VELAR_AGENT_LAB_CHAT_STORAGE ?? join(DesktopRoot, '.velaros/data/storage/chat')
  )
  const sessionId = context.session.externalId ?? context.session.id
  const directoryName = storageSessionDirectoryName(sessionId)
  const manifest = await json(join(root, 'sessions', directoryName, 'archive/manifest.json'))
  const runtime = record(record(manifest?.session)?.runtime)
  if (!manifest || !record(manifest.session))
    return {
      kind: 'void',
      cause: 'artifact-collection-failed',
      detail: `session manifest is unavailable for ${sessionId}`,
      evidence: { sessionId },
    }
  if (
    (runtime?.status === 'awaiting-confirmation' && !runtime.awaitingConfirmationExecutionId) ||
    (runtime?.status === 'awaiting-input' && !runtime.awaitingInputExecutionId)
  )
    return {
      kind: 'fail',
      credit: 0,
      failureClass: 'state-corruption',
      reason: `dangling runtime status: ${String(runtime.status)}`,
      evidence: { sessionId },
    }
  const registry = await json(join(root, 'folders.json'))
  const folders = Array.isArray(registry?.folders) ? registry.folders : []
  const registered = folders.some((folderValue) => {
    const folder = record(folderValue)
    return (
      Array.isArray(folder?.memberSessionIds) &&
      (folder.memberSessionIds as unknown[]).includes(sessionId)
    )
  })
  const sessionDirectories: string[] = await readdir(join(root, 'sessions')).catch(
    (): string[] => []
  )
  if (!registered || !sessionDirectories.includes(directoryName))
    return {
      kind: 'fail',
      credit: 0,
      failureClass: 'state-corruption',
      reason: registered ? 'session directory is missing' : 'folder registry membership is missing',
      evidence: { sessionId, registered },
    }
  return { kind: 'pass', credit: 1, evidence: { sessionId, manifest: 'valid' } }
}

export function createDesktopVerifierRegistry(): VerifierRegistry {
  const registry = new VerifierRegistry()
  registry.register('desktop-real-task-acceptance', desktopRealTaskAcceptanceVerifier)
  registry.register('desktop-execution-terminal', desktopExecutionTerminalVerifier)
  registry.register('desktop-storage-integrity', desktopStorageIntegrityVerifier)
  return registry
}
