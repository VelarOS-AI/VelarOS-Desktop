import type { CodeIntelligenceErrorCode } from '@velaros/core/types/codeIntelligence'

import { AppError } from '@shared/error'

export function codeIntelligenceError(
  code: CodeIntelligenceErrorCode,
  message: string,
  cause?: unknown
): AppError {
  return new AppError('PLATFORM', message, cause, { codeIntelligence: code })
}

export function isCodeIntelligenceError(error: unknown): error is AppError {
  const context = error instanceof AppError ? error.context : null
  return typeof context?.codeIntelligence === 'string'
}
