import type { WorkspaceVerificationKind, WorkspaceVerificationStatus } from '@shared/types'
import type { ChatTraceEvent } from '../../hooks/chat'

export interface SelfIterationVerificationEvidence {
  traceId: string
  toolCallId: string | null
  toolName: string | null
  command: string | null
  cwd: string | null
  exitCode: number | null
  signal: string | null
  durationMs: number | null
  timedOut: boolean
  success: boolean
  verificationKind: WorkspaceVerificationKind
  verificationStatus: WorkspaceVerificationStatus
  issues: string[]
  stdoutTail: string | null
  stderrTail: string | null
  error: string | null
  timestamp: number
}

const VERIFICATION_COMMAND_PATTERN =
  /\b(check|test|typecheck|tsc|lint|eslint|biome|build|vitest|jest|playwright|cypress)\b/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoolean(value: unknown): boolean | null {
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
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .slice(0, 8)
}

function tail(value: unknown, maxLength = 3_000): string | null {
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

function looksLikeVerificationCommand(command: string | null): boolean {
  return command ? VERIFICATION_COMMAND_PATTERN.test(command) : false
}

function readCommandResultEvidence(
  event: ChatTraceEvent,
  startArgs: Record<string, unknown> | undefined
): SelfIterationVerificationEvidence | null {
  const result = isRecord(event.result) ? event.result : null
  const verification = isRecord(result?.verification) ? result.verification : null
  const command = readString(result?.command) ?? readString(startArgs?.command)
  const isVerification = Boolean(verification) || looksLikeVerificationCommand(command)

  if (!isVerification && !event.error) {
    return null
  }

  const status = readVerificationStatus(verification?.status)
  const success = readBoolean(result?.success) ?? (!event.error && status === 'passed')
  const timedOut = readBoolean(result?.timedOut) ?? status === 'timed-out'

  return {
    traceId: event.id,
    toolCallId: event.toolCallId ?? null,
    toolName: event.toolName ?? null,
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
    error: event.error ?? null,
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
): SelfIterationVerificationEvidence | null {
  return extractVerificationEvidence(trace).last ?? null
}

export function isFailedVerificationEvidence(
  evidence: SelfIterationVerificationEvidence | null
): boolean {
  if (!evidence) {
    return false
  }

  return (
    !evidence.success ||
    evidence.verificationStatus === 'failed' ||
    evidence.verificationStatus === 'timed-out' ||
    Boolean(evidence.error)
  )
}

export function summarizeVerificationEvidence(
  evidence: SelfIterationVerificationEvidence | null
): string {
  if (!evidence) {
    return 'No verification run has been captured yet.'
  }

  const status = evidence.success ? 'passed' : evidence.verificationStatus
  const command = evidence.command ?? evidence.toolName ?? 'unknown command'
  const exit = evidence.exitCode ?? evidence.signal ?? '-'

  return `${command} · ${status} · exit ${exit}`
}

export function formatVerificationEvidenceForPrompt(
  evidence: SelfIterationVerificationEvidence | null
): string {
  if (!evidence) {
    return 'Verification evidence: unavailable'
  }

  const issues = evidence.issues.length
    ? evidence.issues.map((issue) => `- ${issue}`).join('\n')
    : 'none'

  return [
    '[Verification Evidence]',
    `Trace ID: ${evidence.traceId}`,
    `Tool: ${evidence.toolName ?? '-'}`,
    `Command: ${evidence.command ?? '-'}`,
    `CWD: ${evidence.cwd ?? '-'}`,
    `Kind: ${evidence.verificationKind}`,
    `Status: ${evidence.verificationStatus}`,
    `Success: ${evidence.success}`,
    `Exit: ${evidence.exitCode ?? evidence.signal ?? '-'}`,
    `Timed out: ${evidence.timedOut}`,
    `Issues:\n${issues}`,
    evidence.error ? `Tool error:\n${evidence.error}` : 'Tool error: none',
    evidence.stderrTail ? `stderr tail:\n${evidence.stderrTail}` : 'stderr tail: none',
    evidence.stdoutTail ? `stdout tail:\n${evidence.stdoutTail}` : 'stdout tail: none',
  ].join('\n')
}
