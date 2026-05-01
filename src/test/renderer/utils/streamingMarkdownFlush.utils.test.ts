import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appendStreamingMarkdownTextTail,
  isCompleteMarkdownTableBlock,
  takeNextStreamingMarkdownFlush,
  type StreamingMarkdownBlockBuffer,
} from '../../../renderer/src/utils/streamingMarkdownFlush.utils'

test('streaming markdown flush keeps normal text on the typewriter path', () => {
  const result = takeNextStreamingMarkdownFlush({
    pendingText: 'hello',
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, 'h')
  assert.equal(result.pendingText, 'ello')
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush emits a complete pipe table as one block', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}Next paragraph`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, table)
  assert.equal(result.pendingText, 'Next paragraph')
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush buffers a table even when the first delta is only a pipe', () => {
  const first = takeNextStreamingMarkdownFlush({
    pendingText: '|',
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(first.emitText, null)
  assert.equal(first.pendingText, '')
  assert.equal(first.blockBuffer?.text, '|')
  assert.equal(first.waitingForBlock, true)

  const tableRest = ' Name | Status |\n| --- | --- |\n| API | Done |\n\nAfter'
  const second = takeNextStreamingMarkdownFlush({
    pendingText: tableRest,
    blockBuffer: first.blockBuffer,
    emittedTextTail: '',
  })

  assert.equal(second.emitText, '| Name | Status |\n| --- | --- |\n| API | Done |\n\n')
  assert.equal(second.pendingText, 'After')
})

test('streaming markdown flush emits complete non-leading-pipe gfm tables as one block', () => {
  const table = 'Name | Status\n--- | ---\nAPI | Done\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}After`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, table)
  assert.equal(result.pendingText, 'After')
  assert.equal(result.blockBuffer, null)
})

test('streaming markdown flush waits for a table terminator before rendering rows', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |'
  const pending = takeNextStreamingMarkdownFlush({
    pendingText: table,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(pending.emitText, null)
  assert.equal(pending.pendingText, '')
  assert.equal(pending.blockBuffer?.confirmed, true)
  assert.equal(pending.blockBuffer?.text, table)
  assert.equal(pending.waitingForBlock, true)

  const released = takeNextStreamingMarkdownFlush({
    pendingText: '',
    blockBuffer: pending.blockBuffer,
    emittedTextTail: '',
    forceRelease: true,
  })

  assert.equal(released.emitText, table)
  assert.equal(released.pendingText, '')
  assert.equal(released.blockBuffer, null)
})

test('streaming markdown flush returns invalid pipe lines to typewriter rendering', () => {
  let blockBuffer: StreamingMarkdownBlockBuffer | null = null
  let pendingText = '| just a normal line\nnot a delimiter\n'

  const first = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer,
    emittedTextTail: '',
  })

  assert.equal(first.emitText, '|')
  assert.equal(first.pendingText, ' just a normal line\nnot a delimiter\n')
  assert.equal(first.blockBuffer, null)

  blockBuffer = first.blockBuffer
  pendingText = first.pendingText

  const second = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer,
    emittedTextTail: appendStreamingMarkdownTextTail('', first.emitText ?? ''),
  })

  assert.equal(second.emitText, ' ')
})

test('complete markdown table detection ignores surrounding blank lines only', () => {
  assert.equal(
    isCompleteMarkdownTableBlock('\n| Name | Status |\n| --- | --- |\n| API | Done |\n'),
    true
  )
  assert.equal(isCompleteMarkdownTableBlock('| Name | Status |\n| --- | --- |'), true)
  assert.equal(
    isCompleteMarkdownTableBlock('Intro\n| Name | Status |\n| --- | --- |\n| API | Done |'),
    false
  )
})
