import { readRawString, unknownJsonRecord } from './unknownJson'

export function projectCodeChunk(value: unknown): string | null {
  const record = unknownJsonRecord(value)
  return record ? readRawString(record.code) : null
}
