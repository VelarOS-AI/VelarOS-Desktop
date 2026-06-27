/**
 * @test-meta
 * title: 会话检查点队列（纯逻辑）
 * summary: 渲染层 · 线性回退：检查点追加、淘汰、删除和标签生成的纯逻辑。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ConversationCheckpoint } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  appendCheckpoint,
  buildCheckpointLabel,
  createCheckpointTimeline,
  findCheckpoint,
  removeCheckpoint,
} from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'

function makeCheckpoint(id: string, messageCount: number): ConversationCheckpoint {
  return {
    id,
    label: `cp-${id}`,
    createdAt: messageCount,
    messageCount,
    cutoffTimestamp: messageCount,
    workspaceSnapshot: { roots: [{ root: '/repo', commitId: `commit-${id}` }] },
    workspaceSupported: true,
  }
}

function buildTimeline(count: number) {
  let timeline = createCheckpointTimeline()
  for (let index = 0; index < count; index += 1) {
    timeline = appendCheckpoint(timeline, makeCheckpoint(`c${index}`, index * 2)).timeline
  }
  return timeline
}

test('appendCheckpoint appends linear checkpoints without activating a travel cursor', () => {
  const timeline = buildTimeline(3)

  assert.deepEqual(
    timeline.checkpoints.map((checkpoint) => checkpoint.id),
    ['c0', 'c1', 'c2']
  )
  assert.equal(timeline.activeCheckpointId, null)
  assert.equal(findCheckpoint(timeline, 'c1')?.id, 'c1')
  assert.equal(findCheckpoint(timeline, 'missing'), null)
})

test('appendCheckpoint evicts the oldest checkpoints after the retention limit', () => {
  let timeline = createCheckpointTimeline()
  const evictedIds: string[] = []
  for (let index = 0; index < 5; index += 1) {
    const result = appendCheckpoint(timeline, makeCheckpoint(`k${index}`, index), 3)
    timeline = result.timeline
    evictedIds.push(...result.evicted.map((checkpoint) => checkpoint.id))
  }

  assert.deepEqual(
    timeline.checkpoints.map((checkpoint) => checkpoint.id),
    ['k2', 'k3', 'k4']
  )
  assert.deepEqual(evictedIds, ['k0', 'k1'])
})

test('removeCheckpoint removes one checkpoint and clears the legacy cursor field', () => {
  const timeline = {
    ...buildTimeline(3),
    activeCheckpointId: 'c1',
  }

  const removed = removeCheckpoint(timeline, 'c1')

  assert.deepEqual(
    removed.checkpoints.map((checkpoint) => checkpoint.id),
    ['c0', 'c2']
  )
  assert.equal(removed.activeCheckpointId, null)
})

test('buildCheckpointLabel folds whitespace, truncates, and falls back to time', () => {
  assert.equal(buildCheckpointLabel('  hello   world  ', 0), 'hello world')
  assert.ok(buildCheckpointLabel('', Date.parse('2026-01-01T00:00:00Z')).startsWith('检查点'))
  assert.ok(buildCheckpointLabel('x'.repeat(100), 0).length <= 49)
})
