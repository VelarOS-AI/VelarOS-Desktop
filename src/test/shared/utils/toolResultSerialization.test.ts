import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
  serializeToolResultForModel,
} from '../../../shared/utils/toolResultSerialization'

test('serializeToolResultForModel truncates oversized string fields', () => {
  const serialized = serializeToolResultForModel({
    stdout: 'a'.repeat(60_000),
  })
  const parsed = deserializeSerializedToolResult(serialized) as { stdout: string }

  assert.equal(typeof parsed.stdout, 'string')
  assert.equal(parsed.stdout.length, 1_001)
  assert.ok(parsed.stdout.endsWith('…'))
})

test('compactToolResultForDisplay keeps structure while shrinking large payloads', () => {
  const compacted = compactToolResultForDisplay({
    count: 3,
    stdout: 'b'.repeat(20_000),
    nested: {
      stderr: 'c'.repeat(20_000),
    },
  }) as {
    count: number
    stdout: string
    nested: { stderr: string }
  }

  assert.equal(compacted.count, 3)
  assert.ok(compacted.stdout.length < 2_000)
  assert.ok(compacted.stdout.endsWith('…'))
  assert.ok(compacted.nested.stderr.endsWith('…'))
})
