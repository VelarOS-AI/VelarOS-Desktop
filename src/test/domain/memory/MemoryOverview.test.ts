/**
 * @test-meta
 * title: 记忆总览索引
 * summary: 领域 · 记忆：验证常驻记忆总览索引的格式、空集与行/字节截断守卫。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord } from '@velaros/core/types'
import { buildMemoryOverviewSection } from '@velaros/memory'

function createMemory(
  id: string,
  kind: MemoryKind,
  overrides: Partial<MemoryRecord> = {}
): MemoryRecord {
  const now = Date.now()
  return {
    id,
    kind,
    title: `title-${id}`,
    summary: `summary-${id}`,
    content: `content-${id}`,
    source: 'chat',
    tags: [],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

test('buildMemoryOverviewSection returns null for empty or all-archived input', () => {
  assert.equal(buildMemoryOverviewSection([]), null)
  assert.equal(
    buildMemoryOverviewSection([createMemory('a', MemoryKinds.PREFERENCE, { archived: true })]),
    null
  )
})

test('buildMemoryOverviewSection formats one labeled line per memory with summary', () => {
  const section = buildMemoryOverviewSection([
    createMemory('1', MemoryKinds.PREFERENCE, { title: 'Prefers bun', summary: 'Use bun, not npm' }),
    createMemory('2', MemoryKinds.FEEDBACK, { title: 'No diff summaries', summary: 'Stop summarizing diffs' }),
    createMemory('3', MemoryKinds.REFERENCE, { title: 'Dashboard', summary: 'https://example.com' }),
  ])

  assert.ok(section)
  assert.match(section!, /## Long-term memory index/)
  assert.match(section!, /- \[preference\] Prefers bun — Use bun, not npm/)
  assert.match(section!, /- \[feedback\] No diff summaries — Stop summarizing diffs/)
  assert.match(section!, /- \[reference\] Dashboard — https:\/\/example\.com/)
})

test('buildMemoryOverviewSection falls back to first content line when summary is empty', () => {
  const section = buildMemoryOverviewSection([
    createMemory('1', MemoryKinds.PREFERENCE, { summary: '', content: 'first line\nsecond line' }),
  ])

  assert.ok(section)
  assert.match(section!, /- \[preference\] title-1 — first line/)
})

test('buildMemoryOverviewSection enforces the line cap and appends a truncation notice', () => {
  const memories = Array.from({ length: 10 }, (_, index) =>
    createMemory(`m${index}`, MemoryKinds.PREFERENCE, { title: `t${index}`, summary: `s${index}` })
  )

  const section = buildMemoryOverviewSection(memories, { maxLines: 3 })

  assert.ok(section)
  const entryLines = section!.split('\n').filter((line) => line.startsWith('- ['))
  assert.equal(entryLines.length, 3)
  assert.match(section!, /Showing part of 10 memories/)
})

test('buildMemoryOverviewSection enforces the byte cap', () => {
  const memories = Array.from({ length: 20 }, (_, index) =>
    createMemory(`m${index}`, MemoryKinds.PREFERENCE, {
      title: `title-with-some-length-${index}`,
      summary: `summary-with-some-length-${index}`,
    })
  )

  const section = buildMemoryOverviewSection(memories, { maxBytes: 200 })

  assert.ok(section)
  assert.match(section!, /Showing part of 20 memories/)
})
