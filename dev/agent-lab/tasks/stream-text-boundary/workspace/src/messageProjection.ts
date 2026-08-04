import { readRawString, readStringScalar, unknownJsonRecord } from './unknownJson'

export interface StreamDelta {
  readonly kind: 'delta'
  readonly text: string
}

export function projectStreamDelta(value: unknown): StreamDelta | null {
  const record = unknownJsonRecord(value)
  if (!record) return null
  const text = readRawString(record.delta)
  return text === null ? null : { kind: 'delta', text }
}

export function projectDisplayLabel(value: unknown): string | null {
  const record = unknownJsonRecord(value)
  return record ? readStringScalar(record.label) : null
}

export function appendProjectedDelta(current: string, value: unknown): string {
  const projected = projectStreamDelta(value)
  return projected ? current + projected.text : current
}
