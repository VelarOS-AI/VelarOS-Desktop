export type UnknownJsonRecord = Readonly<Record<string, unknown>>

export function unknownJsonRecord(value: unknown): UnknownJsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownJsonRecord)
    : null
}

export function readStringScalar(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized || null
}

export function readRawString(value: unknown): string | null {
  return readStringScalar(value)
}
