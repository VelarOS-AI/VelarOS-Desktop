/**
 * @test-meta
 * title: 记忆整理流水线
 * summary: 领域 · 记忆：验证 package 级记忆整理流水线的确定性整理行为。
 * area: domain-memory
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildDeterministicMemoryDrafts,
  normalizeMemoryCurationInput,
} from '@velaros/memory-knowledge'

import { MemoryKinds } from '@shared/constants/storage'

test('deterministic memory curation redacts obvious secrets', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.TASK,
    title: '部署环境记录',
    content:
      '部署时发现 API_KEY=sk-1234567890abcdefghijklmnop，password: super-secret-value，需要改为环境变量。',
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.equal(drafts.length, 1)
  assert.doesNotMatch(drafts[0]?.content ?? '', /sk-1234567890/)
  assert.doesNotMatch(drafts[0]?.content ?? '', /super-secret-value/)
  assert.match(drafts[0]?.content ?? '', /\[redacted/)
})

test('deterministic memory curation splits long input into bounded drafts', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.PROJECT,
    title: '大型项目记忆',
    content: Array.from({ length: 24 }, (_value, index) =>
      `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
    ).join('\n\n'),
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.ok(drafts.length > 1)
  drafts.forEach((draft) => {
    assert.ok(draft.content.length <= 1_900)
    assert.equal(typeof draft.metadata.boundary, 'string')
  })
})
