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
  if (error instanceof Error) {
    return new WorkspaceCliError('EXECUTION_ERROR', error.message, 1)
  }
  return new WorkspaceCliError('EXECUTION_ERROR', String(error), 1)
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
