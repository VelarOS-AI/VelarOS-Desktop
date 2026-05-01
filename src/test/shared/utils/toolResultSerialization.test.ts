import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
  serializeToolResultForModel,
} from '../../../shared/utils/toolResultSerialization'

test('serializeToolResultForModel preserves large-field structure while capping payloads', () => {
  const serialized = serializeToolResultForModel({
    stdout: 'a'.repeat(60_000),
  })
  const parsed = deserializeSerializedToolResult(serialized) as { stdout: string }

  assert.equal(typeof parsed.stdout, 'string')
  assert.ok(serialized.length <= 50_000)
  assert.ok(parsed.stdout.length > 1_000)
  assert.ok(parsed.stdout.length < 60_000)
  assert.ok(parsed.stdout.endsWith('…'))
})

test('compactToolResultForDisplay keeps large payloads when they fit the display budget', () => {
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
  assert.equal(compacted.stdout.length, 20_000)
  assert.equal(compacted.nested.stderr.length, 20_000)
})
