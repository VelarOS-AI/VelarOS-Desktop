import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { splitStreamingMarkdownChunks } from '../../../renderer/src/components/chat/conversation/markdown/messageBubbleMarkdownModel'

import '../../../shared/extensions'

test('streaming markdown chunks split complete tables before following text', () => {
  const chunks = splitStreamingMarkdownChunks(
    '| Name | Status |\n| --- | --- |\n| API | Done |\nNext paragraph'
  )

  assert.deepEqual(
    chunks.map((chunk) => chunk.text),
    ['| Name | Status |\n| --- | --- |\n| API | Done |\n', 'Next paragraph']
  )
  assert.equal(chunks[0]?.isTail, false)
  assert.equal(chunks[1]?.isTail, true)
})

test('streaming markdown chunks keep a tail table together while it is still last', () => {
  const chunks = splitStreamingMarkdownChunks('| Name | Status |\n| --- | --- |\n| API | Done |')

  assert.deepEqual(chunks.map((chunk) => chunk.text), [
    '| Name | Status |\n| --- | --- |\n| API | Done |',
  ])
  assert.equal(chunks[0]?.isTail, true)
})

test('streaming markdown chunks split tables from later paragraphs across blank lines', () => {
  const chunks = splitStreamingMarkdownChunks(
    '| Name | Status |\n| --- | --- |\n| API | Done |\n\nNext paragraph'
  )

  assert.deepEqual(
    chunks.map((chunk) => chunk.text),
    ['| Name | Status |\n| --- | --- |\n| API | Done |\n', 'Next paragraph']
  )
})

