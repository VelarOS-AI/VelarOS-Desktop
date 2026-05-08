import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appendStreamingMarkdownTextTail,
  isCompleteMarkdownTableBlock,
  takeNextStreamingMarkdownFlush,
} from '../../../renderer/src/utils/markdown/streamingMarkdownFlush.utils'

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

test('streaming markdown flush streams a complete pipe table through the typewriter path', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}Next paragraph`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, '|')
  assert.equal(result.pendingText, `${table.slice(1)}Next paragraph`)
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush displays a table as soon as the first pipe arrives', () => {
  const first = takeNextStreamingMarkdownFlush({
    pendingText: '|',
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(first.emitText, '|')
  assert.equal(first.pendingText, '')
  assert.equal(first.blockBuffer, null)
  assert.equal(first.waitingForBlock, false)

  const tableRest = ' Name | Status |\n| --- | --- |\n| API | Done |\n\nAfter'
  const second = takeNextStreamingMarkdownFlush({
    pendingText: tableRest,
    blockBuffer: first.blockBuffer,
    emittedTextTail: '',
  })

  assert.equal(second.emitText, ' ')
  assert.equal(second.pendingText, tableRest.slice(1))
})

test('streaming markdown flush streams non-leading-pipe gfm tables', () => {
  const table = 'Name | Status\n--- | ---\nAPI | Done\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}After`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, 'N')
  assert.equal(result.pendingText, `${table.slice(1)}After`)
  assert.equal(result.blockBuffer, null)
})

test('streaming markdown flush does not wait for a table terminator before rendering rows', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: table,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, '|')
  assert.equal(result.pendingText, table.slice(1))
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush returns invalid pipe lines to typewriter rendering', () => {
  let blockBuffer: ReturnType<typeof takeNextStreamingMarkdownFlush>['blockBuffer'] = null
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
