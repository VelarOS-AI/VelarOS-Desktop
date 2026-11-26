import { type ContentBlock, isContentBlock } from '@velaros/ipc/protocol'
import { expect, test } from 'bun:test'

const blocks = {
  text: { type: 'text', text: 'Answer' },
  thinking: {
    type: 'thinking',
    text: 'Reasoning',
    translatedLocale: 'en-US',
    translationVisible: true,
  },
  'script-execution': {
    type: 'script-execution',
    id: 'script',
    kind: 'execute',
    turnId: 'turn',
    status: 'succeeded',
    source: '1 + 1',
    sourceTruncated: false,
    calls: [],
    error: null,
    durationMs: 1,
  },
  interaction: {
    type: 'interaction',
    id: 'question',
    kind: 'form',
    status: 'answered',
    message: 'Choose',
    fields: [{ id: 'count', label: 'Count', kind: 'number', required: true }],
    answer: { values: { count: 2 } },
  },
  widget: { type: 'widget', id: 'widget', title: 'Preview', code: '<p>Answer</p>', height: 240 },
  'tool-call': { type: 'tool-call', toolCallId: 'tool', toolName: 'custom:run', args: {} },
  'media-generation': {
    type: 'media-generation',
    id: 'video',
    kind: 'video',
    status: 'ready',
    src: 'velaros-media://generated/0123456789abcdef0123456789abcdef/00000000-0000-0000-0000-000000000000.mp4',
  },
  'assistant-generated-file': {
    type: 'assistant-generated-file',
    id: 'image',
    mediaType: 'image/png',
    data: 'bytes',
    size: 5,
  },
  'assistant-source': {
    type: 'assistant-source',
    id: 'source',
    sourceType: 'url',
    url: 'https://example.com',
  },
} satisfies Record<ContentBlock['type'], ContentBlock>

test('all current block kinds retain their complete data without transforming capability bodies', () => {
  const privateBody = { arbitrary: { table: [['first', 1]], custom: true }, extension: ['opaque'] }
  const tool = {
    ...blocks['tool-call'],
    args: privateBody,
    result: privateBody,
    effects: { metadata: privateBody },
  }
  const snapshot = JSON.stringify(tool)
  for (const block of [...Object.values(blocks), tool]) expect(isContentBlock(block)).toBe(true)
  expect(JSON.stringify(tool)).toBe(snapshot)
})

test('known discriminants do not make malformed fields into valid blocks', () => {
  for (const block of [
    { ...blocks.text, text: 123 },
    { ...blocks.thinking, translatedText: {} },
    { ...blocks['script-execution'], durationMs: NaN },
    {
      ...blocks['script-execution'],
      calls: [{ module: 'custom', operation: 'read', status: 'succeeded' }],
    },
    { ...blocks.interaction, fields: [{ id: 'field', label: 'Field', kind: 'unknown' }] },
    { ...blocks.interaction, answer: { values: { count: {} } } },
    { ...blocks.interaction, operation: { label: 'Run', target: [] } },
    { ...blocks.widget, height: Infinity },
    { ...blocks['tool-call'], args: [] },
    { ...blocks['tool-call'], isRunning: 'yes' },
    { ...blocks['media-generation'], src: 'file:///other-directory/video.mp4' },
    { ...blocks['assistant-generated-file'], size: -1 },
    { ...blocks['assistant-source'], url: 42 },
    { type: 'toString' },
    { type: ['text'], text: 'Answer' },
  ])
    expect(isContentBlock(block)).toBe(false)
})
