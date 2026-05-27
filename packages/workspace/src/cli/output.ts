import { WorkspaceError } from '../errors.js'

import {
  WorkspaceCliError,
  type WorkspaceCliErrorEnvelope,
  type WorkspaceCliRunResult,
  WorkspaceCliSchemaVersion,
  type WorkspaceCliSuccessEnvelope,
} from './types.js'

export interface FormatWorkspaceCliSuccessInput {
  kind: string
  workspaceRoot: string
  durationMs: number
  result: unknown
  json: boolean
  text: string
  exitCode?: number
}

export function formatWorkspaceCliSuccess(
  input: FormatWorkspaceCliSuccessInput
): WorkspaceCliRunResult {
  const envelope: WorkspaceCliSuccessEnvelope = {
    schemaVersion: WorkspaceCliSchemaVersion,
    kind: input.kind,
    status: 'ok',
    workspaceRoot: input.workspaceRoot,
    durationMs: input.durationMs,
    result: input.result,
  }
  return {
    envelope,
    text: input.json ? `${JSON.stringify(envelope, null, 2)}\n` : input.text,
    exitCode: input.exitCode ?? 0,
  }
}

export function normalizeWorkspaceCliError(error: unknown): WorkspaceCliError {
  if (error instanceof WorkspaceCliError) return error
  const workspaceError = asWorkspaceDomainError(error)
  if (workspaceError) {
    return new WorkspaceCliError(workspaceError.reason, workspaceError.message, 1, {
      ...workspaceError.details,
      ...(workspaceError.suggestedNextAction
        ? { suggestedNextAction: workspaceError.suggestedNextAction }
        : {}),
    })
  }
  if (error instanceof Error) {
    return new WorkspaceCliError('EXECUTION_ERROR', error.message, 1)
  }
  return new WorkspaceCliError('EXECUTION_ERROR', String(error), 1)
}

interface WorkspaceDomainErrorLike {
  reason: string
  message: string
  details: Record<string, unknown>
  suggestedNextAction?: string
}

function asWorkspaceDomainError(error: unknown): WorkspaceDomainErrorLike | null {
  if (error instanceof WorkspaceError) {
    return {
      reason: error.reason,
      message: error.message,
      details: recordDetails(error.details),
      suggestedNextAction: error.suggestedNextAction,
    }
  }
  if (!isErrorLikeWithReason(error)) return null
  return {
    reason: error.reason,
    message: error.message,
    details: recordDetails(error.details),
    suggestedNextAction:
      typeof error.suggestedNextAction === 'string' ? error.suggestedNextAction : undefined,
  }
}

function isErrorLikeWithReason(value: unknown): value is {
  reason: string
  message: string
  details?: unknown
  suggestedNextAction?: unknown
} {
  return (
    typeof value === 'object' &&
    value !== null &&
    'reason' in value &&
    'message' in value &&
    typeof value.reason === 'string' &&
    typeof value.message === 'string'
  )
}

function recordDetails(details: unknown): Record<string, unknown> {
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    return { ...(details as Record<string, unknown>) }
  }
  return details === undefined ? {} : { details }
}

export function formatWorkspaceCliError(error: unknown, json: boolean): WorkspaceCliRunResult {
  const normalized = normalizeWorkspaceCliError(error)
  const envelope: WorkspaceCliErrorEnvelope = {
    schemaVersion: WorkspaceCliSchemaVersion,
    kind: 'velaros.workspaceCli.error',
    status: 'error',
    error: {
      code: normalized.code,
      message: normalized.message,
      details: normalized.details,
    },
  }
  return {
    envelope,
    text: json
      ? `${JSON.stringify(envelope, null, 2)}\n`
      : `${normalized.code}: ${normalized.message}\n`,
    exitCode: normalized.exitCode,
  }
}
