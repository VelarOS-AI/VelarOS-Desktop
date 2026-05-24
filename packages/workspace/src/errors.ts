export type WorkspaceErrorCode =
  | 'PERMISSION_DENIED'
  | 'BASE_REVISION_MISMATCH'
  | 'TARGET_NOT_FOUND'
  | 'AMBIGUOUS_TARGET'
  | 'LOW_CONFIDENCE_TARGET'
  | 'ANCHOR_MISMATCH'
  | 'PATCH_PARSE_ERROR'
  | 'PATCH_APPLY_ERROR'
  | 'SCOPE_VIOLATION'
  | 'WHOLE_FILE_REWRITE_FORBIDDEN'
  | 'PROTECTED_FILE'
  | 'GENERATED_FILE'
  | 'VALIDATION_FAILED'
  | 'POSTCONDITION_FAILED'
  | 'FORMATTER_CHANGED_TOO_MUCH'
  | 'TEST_FAILED'
  | 'CONFLICT_WITH_EXTERNAL_EDIT'
  | 'NOT_SUPPORTED'
  | 'INVALID_INPUT'

export class WorkspaceError extends Error {
  reason: WorkspaceErrorCode
  details?: unknown
  suggestedNextAction?: string

  constructor(
    reason: WorkspaceErrorCode,
    message: string,
    details?: unknown,
    suggestedNextAction?: string
  ) {
    super(message)
    this.name = 'WorkspaceError'
    this.reason = reason
    this.details = details
    this.suggestedNextAction = suggestedNextAction
  }
}

export function toErrorObject(error: unknown): Record<string, unknown> {
  if (error instanceof WorkspaceError) {
    return {
      name: error.name,
      reason: error.reason,
      message: error.message,
      details: error.details,
      suggestedNextAction: error.suggestedNextAction,
    }
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message }
  }
  if (error === null) {
    return {
      name: 'NullError',
      message: 'A null value was thrown or returned where an error object was expected.',
    }
  }
  if (error === undefined) {
    return {
      name: 'UndefinedError',
      message: 'An undefined value was thrown or returned where an error object was expected.',
    }
  }
  return { message: String(error) }
}

export type WorkspaceFailureReason = WorkspaceErrorCode
