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

void test('content formatting preserves text while IPC previews keep a bounded prefix', () => {
  const raw = `{unfinished\n${'line\n'.repeat(100_000)}TAIL`
  assert.equal(formatDebugContent(raw), raw)
  const preview = serializeDebugPreview(raw)
  assert.equal(preview.text?.length, 8_192)
  assert.equal(preview.text, `${raw.slice(0, 8_191)}…`)
  assert.equal(preview.truncated, true)
  assert.equal(formatDebugContent(undefined), '')
})

void test('IPC previews bound nested attachment strings and preserve small values', () => {
  const preview = serializeDebugPreview({ image: `data:image/png;base64,${'A'.repeat(1_000_000)}` })
  assert.ok(preview.text)
  assert.ok(preview.text.length <= 8_192)
  assert.equal(preview.truncated, true)
  assert.deepEqual(serializeDebugPreview({ ok: true, count: 0 }), {
    text: '{"ok":true,"count":0}',
    truncated: false,
  })
  assert.deepEqual(serializeDebugPreview(undefined), { text: null, truncated: false })
  const circular: { self?: unknown } = {}
  circular.self = circular
  assert.deepEqual(serializeDebugPreview(circular), { text: '[object Object]', truncated: false })
})
