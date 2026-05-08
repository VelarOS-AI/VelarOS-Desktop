import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compactToolInputForModel,
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
  ModelToolResultMaxSerializedLength,
  serializeToolResultForModel,
} from '../../../shared/utils/toolResultSerialization'

test('serializeToolResultForModel caps large model payloads aggressively', () => {
  const serialized = serializeToolResultForModel({
    stdout: 'a'.repeat(60_000),
  })
  const parsed = deserializeSerializedToolResult(serialized) as { stdout: string }

  assert.equal(typeof parsed.stdout, 'string')
  assert.ok(serialized.length <= ModelToolResultMaxSerializedLength)
  assert.ok(parsed.stdout.length <= 800)
  assert.ok(parsed.stdout.length < 60_000)
  assert.ok(parsed.stdout.endsWith('…'))
})

test('serializeToolResultForModel keeps nested listings below the provider budget', () => {
  const files = Array.from({ length: 400 }, (_, index) => ({
    path: `/Users/mac/VelarOS-Desktop/src/module-${index}/component-${index}.tsx`,
    type: index % 3 === 0 ? 'directory' : 'file',
    children: Array.from({ length: 25 }, (_, childIndex) => ({
      path: `/Users/mac/VelarOS-Desktop/src/module-${index}/child-${childIndex}/index.ts`,
      type: 'file',
    })),
  }))

  const serialized = serializeToolResultForModel({ files })
  const parsed = deserializeSerializedToolResult(serialized) as { files?: unknown[] }

  assert.ok(serialized.length <= ModelToolResultMaxSerializedLength)
  assert.ok(Array.isArray(parsed.files) || Reflect.get(parsed, '__truncated') === true)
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

test('compactToolInputForModel summarizes generated file payloads', () => {
  const content = '# Report\n\n'.repeat(2_000)
  const compacted = compactToolInputForModel({
    path: '/tmp/report.md',
    content,
    options: {
      mimeType: 'text/markdown',
    },
  })

  assert.equal(compacted.path, '/tmp/report.md')
  assert.equal((compacted.options as { mimeType: string }).mimeType, 'text/markdown')
  assert.equal(typeof compacted.content, 'string')
  assert.notEqual(compacted.content, content)
  assert.match(compacted.content as string, /omitted \d+ chars from "content"/)
  assert.ok(JSON.stringify(compacted).length < 2_000)
})

test('serializeToolResultForModel removes UI-only approval notices', () => {
  const serialized = serializeToolResultForModel({
    ok: true,
    capabilityAutoApprovalNotice: {
      id: 'capability-auto-approval:workspace-execute:none:123',
      categories: ['workspace-execute'],
      promptFeatures: [],
      reason: 'Need command execution',
      message: '全局自动批准已允许这次按需能力请求。',
      approvedAt: 123,
    },
  })
  const parsed = deserializeSerializedToolResult(serialized) as Record<string, unknown>

  assert.equal(parsed.ok, true)
  assert.equal(parsed.capabilityAutoApprovalNotice, undefined)
})
