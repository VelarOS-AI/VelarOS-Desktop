import { AppError } from '@velaros/core/error'

const TEXT_EXCERPT_CHARS = 500

export function buildTextExcerpt(text: string, needle: string): string {
  const index = text.indexOf(needle)
  if (index < 0) return text.slice(0, TEXT_EXCERPT_CHARS)

  const start = Math.max(0, index - Math.floor(TEXT_EXCERPT_CHARS / 2))
  return text.slice(start, start + TEXT_EXCERPT_CHARS)
}

export function isAbortError(error: any): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export const errorMessage = AppError.getMessage.bind(AppError)
