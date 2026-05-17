import {
  DefaultMaxRetrieveChars,
  DefaultSearchResults,
  MaxRetrieveChars,
  MaxSearchResults,
} from './Limits'

function clampMaxChars(value: LooseOptional<number>): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), MaxRetrieveChars)
    : DefaultMaxRetrieveChars
}

function clampMaxResults(value: LooseOptional<number>): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), MaxSearchResults)
    : DefaultSearchResults
}

function truncate(value: string, maxChars: number): string {
  const trimmed = value.trim()
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars).trimEnd()}...` : trimmed
}

function stringifyPayload(value: unknown, maxChars: number): string {
  if (typeof value === 'string') {
    return truncate(value, maxChars)
  }

  try {
    return truncate(JSON.stringify(value, null, 2), maxChars)
  } catch (error) {
    Log.tag('ContextRetrievalText').debug('failed to stringify context retrieval payload', {
      error,
    })
    return truncate(String(value), maxChars)
  }
}

export {
  clampMaxChars,
  clampMaxResults,
  stringifyPayload,
  truncate,
}
