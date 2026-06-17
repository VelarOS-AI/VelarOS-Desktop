/**
 * @test-meta
 * title: 富文本刷新工具函数
 * summary: 渲染层 · 工具函数工具函数：富文本刷新的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  appendStreamingMarkdownTextTail,
  isCompleteMarkdownTableBlock,
  resolvePlainTextStreamingFlushChunkSize,
  resolveStreamingFlushChunkSize,
  takeNextStreamingMarkdownFlush,
} from '../../../renderer/src/utils/markdown/streamingMarkdownFlush.utils'

test('streaming markdown flush streams normal text one character at a time', () => {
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

test('streaming markdown flush streams a complete pipe table through the progressive path', () => {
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

test('streaming markdown flush falls back to character streaming after pipe text is plain', () => {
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
  assert.equal(second.pendingText, 'just a normal line\nnot a delimiter\n')
})

test('resolveStreamingFlushChunkSize stays at 1 for small backlog', () => {
  assert.equal(resolveStreamingFlushChunkSize(1), 1)
  assert.equal(resolveStreamingFlushChunkSize(96), 1)
})

test('takeNextStreamingMarkdownFlush accelerates large normal text backlogs', () => {
  const pendingText = 'x'.repeat(200)
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })
  const chunkSize = resolvePlainTextStreamingFlushChunkSize(pendingText.length)

  assert.equal(chunkSize, 4)
  assert.equal(result.emitText?.length, chunkSize)
  assert.equal(result.pendingText.length, pendingText.length - chunkSize)
})

test('takeNextStreamingMarkdownFlush keeps table backlogs on the progressive batch path', () => {
  const pendingText = `| Name | Status |
| --- | --- |
${Array.from({ length: 40 }, (_, index) => `| API ${index} | Done |\n`).join('')}`
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText?.length, 24)
  assert.equal(result.pendingText.length, pendingText.length - 24)
})

test('takeNextStreamingMarkdownFlush uses mid tier for multi-kilobyte table backlog', () => {
  const pendingText = `| Name | Status |
| --- | --- |
${Array.from({ length: 160 }, (_, index) => `| API ${index} | ${'y'.repeat(12)} |\n`).join('')}`
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText?.length, 96)
  assert.equal(result.pendingText.length, pendingText.length - 96)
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
