import { isCommandToolName } from '@shared/constants/toolRendering'
import type { ChatMessage, ContentBlock, ToolCallBlock } from '@shared/types'
import { extractMessageFileChangeDescriptors } from '@utils/chat/messageFileChangeSummary.utils'

const RESULT_SUMMARY_LIMIT = 180
const RESULT_DETAILS_LIMIT = 1200
const VERIFICATION_SUMMARY_LIMIT = 500
const MAX_CHANGED_FILES = 8
const log = typeof Log === 'undefined' ? null : Log.tag('workbench-action-result-evidence')

export interface WorkbenchActionRunVerificationEvidence {
  command: Nullable<string>
  success: Nullable<boolean>
  exitCode: Nullable<number>
  summary: Nullable<string>
}

export interface WorkbenchActionRunResultEvidence {
  resultSummary: Nullable<string>
  resultDetails: Nullable<string>
  changedFiles: string[]
  verificationEvidence: Nullable<WorkbenchActionRunVerificationEvidence>
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Nullable<Record<string, unknown>>, key: string): Nullable<string> {
  const value = record?.[key]
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed.length ? trimmed : null
}

function readNumber(record: Nullable<Record<string, unknown>>, key: string): Nullable<number> {
  const value = record?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoolean(record: Nullable<Record<string, unknown>>, key: string): Nullable<boolean> {
  const value = record?.[key]
  return typeof value === 'boolean' ? value : null
}

function readRecordsArray(
  record: Nullable<Record<string, unknown>>,
  key: string
): Array<Record<string, unknown>> {
  const value = record?.[key]
  if (!Array.isArray(value)) {
    return []
  }

  return value.map(asRecord).filter((item): item is Record<string, unknown> => !!item)
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function truncate(value: string, limit: number): string {
  const trimmed = value.trim()
  if (trimmed.length <= limit) {
    return trimmed
  }

  return `${trimmed.slice(0, limit)}...`
}

function tail(value: string, limit: number): string {
  const trimmed = value.trim()
  if (trimmed.length <= limit) {
    return trimmed
  }

  return `...${trimmed.slice(trimmed.length - limit)}`
}

function extractMessageText(message: ChatMessage | undefined): string {
  if (!message) {
    return ''
  }

  return message.blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text.trimEnd())
    .filter((text) => text.trim().length > 0)
    .join('\n\n')
    .trim()
}

function readResultRecord(block: ToolCallBlock): Nullable<Record<string, unknown>> {
  const result = asRecord(block.result)
  if (result) {
    return result
  }

  if (typeof block.serializedResult !== 'string' || !block.serializedResult.trim()) {
    return null
  }

  try {
    return asRecord(JSON.parse(block.serializedResult))
  } catch (error) {
    log?.debug('解析 action 工具结果失败，跳过结构化证据', {
      error: String(error),
    })
    return null
  }
}

function readCommand(block: ToolCallBlock, result: Nullable<Record<string, unknown>>): Nullable<string> {
  const args = asRecord(block.args)
  return (
    readString(result, 'command') ??
    readString(result, 'cmd') ??
    readString(args, 'command') ??
    readString(args, 'cmd')
  )
}

function readCommandOutputSummary(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>
): Nullable<string> {
  const stderr = readString(result, 'stderr')
  const stdout = readString(result, 'stdout')
  const message = readString(result, 'message')
  const error = block.error?.trim() || null
  const parts = [
    stderr ? `stderr: ${tail(stderr, VERIFICATION_SUMMARY_LIMIT)}` : null,
    stdout ? `stdout: ${tail(stdout, VERIFICATION_SUMMARY_LIMIT)}` : null,
    message,
    error,
  ].filter((part): part is string => !!part)

  if (!parts.length) {
    return null
  }

  return truncate(parts.join('\n'), VERIFICATION_SUMMARY_LIMIT)
}

function buildCommandEvidence(block: ToolCallBlock): Nullable<WorkbenchActionRunVerificationEvidence> {
  const result = readResultRecord(block)
  if (!isCommandToolName(block.toolName)) {
    return null
  }

  const exitCode = readNumber(result, 'exitCode')
  const success = readBoolean(result, 'success') ?? (exitCode == null ? null : exitCode === 0)

  return {
    command: readCommand(block, result),
    success,
    exitCode,
    summary: readCommandOutputSummary(block, result),
  }
}

function readStepCommand(step: Record<string, unknown>): Nullable<string> {
  const result = asRecord(step.result)
  const suggestion = asRecord(step.suggestion)
  return (
    readString(suggestion, 'command') ??
    readString(result, 'command') ??
    readString(step, 'command')
  )
}

function readStepResult(step: Record<string, unknown>): Nullable<Record<string, unknown>> {
  return asRecord(step.result) ?? step
}

function buildVerificationPlanEvidence(
  block: ToolCallBlock
): Nullable<WorkbenchActionRunVerificationEvidence> {
  if (block.toolName !== 'run_verification_plan') {
    return null
  }

  const result = readResultRecord(block)
  const steps = readRecordsArray(result, 'steps')
  const lastStep = (isPresent(steps[steps.length - 1]) ? steps[steps.length - 1] : null)
  const lastStepResult = lastStep ? readStepResult(lastStep) : null
  const overallStatus = readString(result, 'overallStatus')
  const explicitSuccess = readBoolean(result, 'success')
  const stepSuccess =
    steps.length > 0
      ? steps.every((step) => readBoolean(readStepResult(step), 'success') === true)
      : null
  const success =
    explicitSuccess ??
    (overallStatus === 'passed'
      ? true
      : overallStatus === 'failed' || overallStatus === 'timed-out'
        ? false
        : stepSuccess)
  const summaryParts = [
    overallStatus ? `overall: ${overallStatus}` : null,
    readCommandOutputSummary(block, lastStepResult),
  ].filter((part): part is string => !!part)

  return {
    command: lastStep ? readStepCommand(lastStep) : readCommand(block, result),
    success,
    exitCode: readNumber(lastStepResult, 'exitCode'),
    summary: summaryParts.length
      ? truncate(summaryParts.join('\n'), VERIFICATION_SUMMARY_LIMIT)
      : null,
  }
}

function buildVerificationEvidence(
  message: ChatMessage | undefined
): Nullable<WorkbenchActionRunVerificationEvidence> {
  if (!message) {
    return null
  }

  const toolBlocks = message.blocks.filter(
    (block): block is ToolCallBlock => block.type === 'tool-call'
  )

  for (const block of [...toolBlocks].reverse()) {
    const verificationPlanEvidence = buildVerificationPlanEvidence(block)
    if (verificationPlanEvidence) {
      return verificationPlanEvidence
    }

    const commandEvidence = buildCommandEvidence(block)
    if (commandEvidence) {
      return commandEvidence
    }
  }

  return null
}

function buildChangedFiles(message: ChatMessage | undefined): string[] {
  if (!message) {
    return []
  }

  return [
    ...new Set(
      extractMessageFileChangeDescriptors(message)
        .map((descriptor) => descriptor.path.trim())
        .filter((path) => path.length > 0)
    ),
  ].slice(0, MAX_CHANGED_FILES)
}

export function buildWorkbenchActionRunResultEvidence(
  message: ChatMessage | undefined,
  fallbackError?: LooseOptional<string>
): WorkbenchActionRunResultEvidence {
  const text = extractMessageText(message)
  const fallback = fallbackError?.trim() || ''
  const details = text || fallback
  const summarySource = normalizeText(text || fallback)

  return {
    resultSummary: summarySource ? truncate(summarySource, RESULT_SUMMARY_LIMIT) : null,
    resultDetails: details ? truncate(details, RESULT_DETAILS_LIMIT) : null,
    changedFiles: buildChangedFiles(message),
    verificationEvidence: buildVerificationEvidence(message),
  }
}
