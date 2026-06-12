/**
 * @test-meta
 * title: 输出渲染模型
 * summary: 渲染层 · 工具函数：验证输出渲染模型的核心行为与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  formatBytes,
  formatDate,
  getMemoryTitle,
  getUrlHost,
  normalizeSearchResultItems,
  readGitCommits,
  readMemoryItems,
  readNumber,
  readRecord,
  readString,
} from '../../../renderer/src/components/debug/toolRenders/richOutput/richOutputRenderModel'
import type { MessageKey } from '../../../renderer/src/i18n'

test('read helpers narrow unknown JSON shapes safely', () => {
  assert.equal(readRecord(null), null)
  assert.equal(readRecord([]), null)
  assert.deepEqual(readRecord({ a: 1 }), { a: 1 })
  assert.equal(readString('  hi  '), 'hi')
  assert.equal(readString('   '), null)
  assert.equal(readString(3), null)
  assert.equal(readNumber('x'), null)
  assert.equal(readNumber(2.5), 2.5)
})

test('normalizeSearchResultItems drops empty rows and maps snake_case ids', () => {
  assert.deepEqual(
    normalizeSearchResultItems(
      [{ title: 'A', url: 'https://a.test', source_id: 's1', content: 'c' }],
      'UNT'
    ),
    [
      {
        title: 'A',
        url: 'https://a.test',
        content: 'c',
        sourceId: 's1',
      },
    ]
  )
  assert.deepEqual(normalizeSearchResultItems([], 'UNT'), [])
  assert.deepEqual(
    normalizeSearchResultItems([{ title: '', url: '' }], 'fallback'),
    []
  )
})

test('readMemoryItems accepts memories or results array', () => {
  assert.deepEqual(
    readMemoryItems({
      memories: [{ id: '1', title: 'T', snippet: 'S' }],
    }),
    [
      {
        id: '1',
        kind: 'memory',
        title: 'T',
        tags: [],
        snippet: 'S',
      },
    ]
  )
})

test('readGitCommits fills short hash from hash', () => {
  assert.deepEqual(
    readGitCommits({
      commits: [{ hash: 'abcdef0123456789', authorName: 'A', subject: 'S', date: 'today' }],
    }),
    [
      {
        hash: 'abcdef0123456789',
        shortHash: 'abcdef0',
        authorName: 'A',
        date: 'today',
        subject: 'S',
      },
    ]
  )
})

test('getMemoryTitle maps tool names', () => {
  const passthrough = ((key: MessageKey) => key) as (key: MessageKey) => string

  assert.equal(getMemoryTitle('search_memories', passthrough, 'browse'), 'chat.richMemoryBrowseTitle')
  assert.equal(getMemoryTitle('search_memories', passthrough, 'entity'), 'chat.richMemoryEntityTitle')
  assert.equal(getMemoryTitle('search_memories', passthrough, 'profile'), 'chat.richUserProfileTitle')
  assert.equal(getMemoryTitle('unknown_tool', passthrough), 'chat.richMemoryRecallTitle')
})

test('formatBytes and getUrlHost stay stable', () => {
  assert.equal(formatBytes(null), null)
  assert.equal(formatBytes(500), '500 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(getUrlHost('not-a-url'), null)
  assert.equal(getUrlHost('https://ex.com/path'), 'ex.com')
})

test('formatDate handles numeric epochs and invalid input', () => {
  const label = formatDate(1_700_000_000_000, 'en-US')
  assert.equal(typeof label, 'string')
  assert.ok(label && label.length > 0)
  assert.equal(formatDate('totally invalid', 'en-US'), null)
})
