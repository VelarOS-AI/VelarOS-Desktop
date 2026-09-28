import assert from 'node:assert/strict'
import { test } from 'node:test'

import { serializeDebugPreview } from '../../../../../src/renderer/src/hooks/debug/debugPreview.utils'
import { formatDebugContent } from '../../../../../src/renderer/src/utils/debug/formatDebugContent'

void test('compact JSON is indented and multiline values display actual lines', () => {
  assert.equal(
    formatDebugContent('{"a":{"b":[1,2]}}'),
    '{\n  "a": {\n    "b": [\n      1,\n      2\n    ]\n  }\n}'
  )
  const value = {
    content: 'first\nsecond\tcolumn',
    literal: String.raw`a\nb`,
    path: String.raw`C:\new\root`,
  }
  const text = formatDebugContent(JSON.stringify(value))
  assert.ok(text.includes('first\nsecond\tcolumn'))
  assert.ok(text.includes(JSON.stringify(value.literal)))
  assert.ok(text.includes(JSON.stringify(value.path)))
})

void test('plain text and incomplete JSON remain intact and long IPC payloads are complete', () => {
  const raw = `{unfinished\n${'line\n'.repeat(100_000)}TAIL`
  assert.equal(formatDebugContent(raw), raw)
  assert.equal(serializeDebugPreview(raw).text, raw)
  assert.equal(serializeDebugPreview(raw).truncated, false)
  assert.equal(formatDebugContent(undefined), '')
})
