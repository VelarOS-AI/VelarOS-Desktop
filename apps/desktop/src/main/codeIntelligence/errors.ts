import { isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { CodeIntelligenceErrorCode } from '@velaros-ai/core/types/codeIntelligence'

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
