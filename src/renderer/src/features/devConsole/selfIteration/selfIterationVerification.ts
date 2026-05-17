import type { WorkspaceVerificationKind, WorkspaceVerificationStatus } from '@shared/types'
import type { ChatTraceEvent } from '@hooks/chat'

export interface SelfIterationVerificationEvidence {
  traceId: string
  toolCallId: Nullable<string>
  toolName: Nullable<string>
  command: Nullable<string>
  cwd: Nullable<string>
  exitCode: Nullable<number>
  signal: Nullable<string>
  durationMs: Nullable<number>
  timedOut: boolean
  success: boolean
  verificationKind: WorkspaceVerificationKind
  verificationStatus: WorkspaceVerificationStatus
  issues: string[]
  stdoutTail: Nullable<string>
  stderrTail: Nullable<string>
  error: Nullable<string>
  timestamp: number
}

const VERIFICATION_COMMAND_PATTERN =
  /\b(check|test|typecheck|tsc|lint|eslint|biome|build|vitest|jest|playwright|cypress)\b/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null
}

function readString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoolean(value: unknown): Nullable<boolean> {
  return typeof value === 'boolean' ? value : null
}

function readVerificationKind(value: unknown): WorkspaceVerificationKind {
  return value === 'build' ||
    value === 'lint' ||
    value === 'test' ||
    value === 'typecheck' ||
    value === 'unknown'
    ? value
    : 'unknown'
}

function readVerificationStatus(value: unknown): WorkspaceVerificationStatus {
  return value === 'failed' || value === 'passed' || value === 'timed-out' || value === 'unknown'
    ? value
    : 'unknown'
}

function readIssues(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .slice(0, 8)
}

function tail(value: unknown, maxLength = 3_000): Nullable<string> {
  const text = readString(value)
  if (!text) {
    return null
  }

  return text.length > maxLength ? text.slice(-maxLength) : text
}

function getStartArgsByToolCallId(trace: ChatTraceEvent[]): Map<string, Record<string, unknown>> {
  const argsByToolCallId = new Map<string, Record<string, unknown>>()

  trace.forEach((event) => {
    if (event.kind === 'tool-start' && event.toolCallId && event.args) {
      argsByToolCallId.set(event.toolCallId, event.args)
    }
  })

  return argsByToolCallId
}

function looksLikeVerificationCommand(command: Nullable<string>): boolean {
  return command ? VERIFICATION_COMMAND_PATTERN.test(command) : false
}

function readCommandResultEvidence(
  event: ChatTraceEvent,
  startArgs: Record<string, unknown> | undefined
): Nullable<SelfIterationVerificationEvidence> {
  const result = isRecord(event.result) ? event.result : null
  const verification = isRecord(result?.verification) ? result.verification : null
  const command = readString(result?.command) ?? readString(startArgs?.command)
  const isVerification = !!verification || looksLikeVerificationCommand(command)

  if (!isVerification && !event.error) {
    return null
  }

  const status = readVerificationStatus(verification?.status)
  const success = readBoolean(result?.success) ?? (!event.error && status === 'passed')
  const timedOut = readBoolean(result?.timedOut) ?? status === 'timed-out'

  return {
    traceId: event.id,
    toolCallId: (isPresent(event.toolCallId) ? event.toolCallId : null),
    toolName: (isPresent(event.toolName) ? event.toolName : null),
    command,
    cwd: readString(result?.cwd) ?? readString(startArgs?.cwd),
    exitCode: readNumber(result?.exitCode),
    signal: readString(result?.signal),
    durationMs: readNumber(result?.durationMs),
    timedOut,
    success,
    verificationKind: readVerificationKind(verification?.kind),
    verificationStatus: status === 'unknown' && event.error ? 'failed' : status,
    issues: readIssues(verification?.issues),
    stdoutTail: tail(result?.stdout),
    stderrTail: tail(result?.stderr),
    error: (isPresent(event.error) ? event.error : null),
    timestamp: event.timestamp,
  }
}

export function extractVerificationEvidence(
  trace: ChatTraceEvent[]
): SelfIterationVerificationEvidence[] {
  const argsByToolCallId = getStartArgsByToolCallId(trace)

  return trace
    .filter((event) => event.kind === 'tool-finish')
    .map((event) => readCommandResultEvidence(event, argsByToolCallId.get(event.toolCallId ?? '')))
    .filter((evidence): evidence is SelfIterationVerificationEvidence => !!evidence)
}

export function getLatestVerificationEvidence(
  trace: ChatTraceEvent[]
): Nullable<SelfIterationVerificationEvidence> {
  return (<T,>(value: T) => (isPresent(value) ? value : null))(extractVerificationEvidence(trace).last)
}

export function isFailedVerificationEvidence(
  evidence: Nullable<SelfIterationVerificationEvidence>
): boolean {
  if (!evidence) {
    return false
  }

  return (
    !evidence.success ||
    evidence.verificationStatus === 'failed' ||
    evidence.verificationStatus === 'timed-out' ||
    !!evidence.error
  )
}

export function summarizeVerificationEvidence(
  evidence: Nullable<SelfIterationVerificationEvidence>
): string {
  if (!evidence) {
    return '尚未捕获验证运行。'
  }

  const status = evidence.success ? '已通过' : evidence.verificationStatus
  const command = evidence.command ?? evidence.toolName ?? '未知命令'
  const exit = evidence.exitCode ?? evidence.signal ?? '-'

  return `${command} · ${status} · 退出 ${exit}`
}

export function formatVerificationEvidenceForPrompt(
  evidence: Nullable<SelfIterationVerificationEvidence>
): string {
  if (!evidence) {
    return '验证证据：不可用'
  }

  const issues = evidence.issues.length
    ? evidence.issues.map((issue) => `- ${issue}`).join('\n')
    : '无'

  return [
    '[验证证据]',
    `Trace ID：${evidence.traceId}`,
    `工具：${evidence.toolName ?? '-'}`,
    `命令：${evidence.command ?? '-'}`,
    `CWD：${evidence.cwd ?? '-'}`,
    `类型：${evidence.verificationKind}`,
    `状态：${evidence.verificationStatus}`,
    `成功：${evidence.success}`,
    `退出：${evidence.exitCode ?? evidence.signal ?? '-'}`,
    `超时：${evidence.timedOut}`,
    `问题：\n${issues}`,
    evidence.error ? `工具错误：\n${evidence.error}` : '工具错误：无',
    evidence.stderrTail ? `stderr 尾部：\n${evidence.stderrTail}` : 'stderr 尾部：无',
    evidence.stdoutTail ? `stdout 尾部：\n${evidence.stdoutTail}` : 'stdout 尾部：无',
  ].join('\n')
}
