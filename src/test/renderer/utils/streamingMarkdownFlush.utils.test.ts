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
  isCompleteMarkdownTableBlock,
  takeNextStreamingMarkdownFlush,
} from '../../../renderer/src/utils/markdown/streamingMarkdownFlush.utils'

test('streaming markdown flush releases normal text immediately for display-layer pacing', () => {
  const result = takeNextStreamingMarkdownFlush({
    pendingText: 'hello',
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, 'hello')
  assert.equal(result.pendingText, '')
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush releases a complete pipe table immediately for display-layer pacing', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}Next paragraph`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, `${table}Next paragraph`)
  assert.equal(result.pendingText, '')
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush releases available table text without waiting for a terminator', () => {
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

  assert.equal(second.emitText, tableRest)
  assert.equal(second.pendingText, '')
})

test('streaming markdown flush releases non-leading-pipe gfm tables immediately', () => {
  const table = 'Name | Status\n--- | ---\nAPI | Done\n\n'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: `${table}After`,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, `${table}After`)
  assert.equal(result.pendingText, '')
  assert.equal(result.blockBuffer, null)
})

test('streaming markdown flush does not wait for a table terminator before rendering rows', () => {
  const table = '| Name | Status |\n| --- | --- |\n| API | Done |'
  const result = takeNextStreamingMarkdownFlush({
    pendingText: table,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, table)
  assert.equal(result.pendingText, '')
  assert.equal(result.blockBuffer, null)
  assert.equal(result.waitingForBlock, false)
})

test('streaming markdown flush releases plain pipe text without data-layer pacing', () => {
  const pendingText = '| just a normal line\nnot a delimiter\n'

  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText, pendingText)
  assert.equal(result.pendingText, '')
  assert.equal(result.blockBuffer, null)
})

test('takeNextStreamingMarkdownFlush releases large normal text backlogs immediately', () => {
  const pendingText = 'x'.repeat(200)
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText?.length, pendingText.length)
  assert.equal(result.pendingText.length, 0)
})

test('takeNextStreamingMarkdownFlush releases all pending text when forced before stream events', () => {
  const pendingText = 'x'.repeat(200)
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
    forceRelease: true,
  })

  assert.equal(result.emitText?.length, pendingText.length)
  assert.equal(result.pendingText.length, 0)
})

test('takeNextStreamingMarkdownFlush releases table backlogs immediately', () => {
  const pendingText = `| Name | Status |
| --- | --- |
${Array.from({ length: 40 }, (_, index) => `| API ${index} | Done |\n`).join('')}`
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText?.length, pendingText.length)
  assert.equal(result.pendingText.length, 0)
})

test('takeNextStreamingMarkdownFlush releases multi-kilobyte table backlogs immediately', () => {
  const pendingText = `| Name | Status |
| --- | --- |
${Array.from({ length: 160 }, (_, index) => `| API ${index} | ${'y'.repeat(12)} |\n`).join('')}`
  const result = takeNextStreamingMarkdownFlush({
    pendingText,
    blockBuffer: null,
    emittedTextTail: '',
  })

  assert.equal(result.emitText?.length, pendingText.length)
  assert.equal(result.pendingText.length, 0)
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
