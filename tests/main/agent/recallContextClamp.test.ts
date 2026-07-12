import { describe, expect, test } from 'bun:test'

import { recallContextSchema } from '../../../src/main/tools/collections/builtin/ContextRetrieval'

describe('recall_context maxChars 钳制(不再硬报错)', () => {
  test('超上限 50000 → 夹到 30000,不抛错', () => {
    const parsed = recallContextSchema.parse({ query: 'x', maxChars: 50_000 })
    expect(parsed.maxChars).toBe(30_000)
  })
  test('低于下限 200 → 夹到 1000', () => {
    const parsed = recallContextSchema.parse({ query: 'x', maxChars: 200 })
    expect(parsed.maxChars).toBe(1_000)
  })
  test('范围内 12000 → 原样', () => {
    const parsed = recallContextSchema.parse({ query: 'x', maxChars: 12_000 })
    expect(parsed.maxChars).toBe(12_000)
  })
  test('省略 → undefined(不报错)', () => {
    const parsed = recallContextSchema.parse({ query: 'x' })
    expect(parsed.maxChars).toBeUndefined()
  })
})
