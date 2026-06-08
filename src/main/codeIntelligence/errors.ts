import type { CodeIntelligenceErrorCode } from '@velaros/core/types/codeIntelligence'

import { AppError } from '@velaros/core/error'

export function codeIntelligenceError(
  code: CodeIntelligenceErrorCode,
  message: string,
  cause?: unknown
): AppError {
  return new AppError('PLATFORM', message, cause, { codeIntelligence: code })
}

export function isCodeIntelligenceError(error: unknown): error is AppError {
  const context = error instanceof AppError ? error.context : null
  return isString(context?.codeIntelligence)
}
