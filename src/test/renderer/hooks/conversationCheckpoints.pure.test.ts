/**
 * @test-meta
 * title: 会话检查点时间线（纯逻辑）
 * summary: 渲染层 · 会话级时间旅行：检查点追加/前进后退/fork/保留上限的纯逻辑。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import type { ConversationCheckpoint } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  appendCheckpoint,
  buildCheckpointLabel,
  canStepBack,
  canStepForward,
  createCheckpointTimeline,
  forkAtCheckpoint,
  isTimeTraveling,
  jumpToCheckpoint,
  reconcileCheckpointTimelineWithHead,
  removeCheckpoint,
  resolveCheckpointComposerUserMessage,
  stepBack,
  stepForward,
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

test('appendCheckpoint 追加后游标停在头部', () => {
  const timeline = buildTimeline(3)
  assert.equal(timeline.checkpoints.length, 3)
  assert.equal(timeline.activeCheckpointId, null)
  assert.equal(isTimeTraveling(timeline), false)
})

test('stepBack/stepForward 非破坏式前进后退，保留未来历史', () => {
  const timeline = buildTimeline(3)
  assert.equal(canStepBack(timeline), true)
  assert.equal(canStepForward(timeline), false)

  const back1 = stepBack(timeline)
  assert.ok(back1)
  assert.equal(back1.target?.id, 'c2')
  assert.equal(back1.timeline.activeCheckpointId, 'c2')

  const back2 = stepBack(back1.timeline)
  assert.ok(back2)
  assert.equal(back2.target?.id, 'c1')

  // 后退不丢弃任何检查点。
  assert.equal(back2.timeline.checkpoints.length, 3)
  assert.equal(canStepForward(back2.timeline), true)

  const fwd = stepForward(back2.timeline)
  assert.ok(fwd)
  assert.equal(fwd.target?.id, 'c2')

  // 越过最后一个检查点回到头部（target=null）。
  const fwd2 = stepForward(fwd.timeline)
  assert.ok(fwd2)
  assert.equal(fwd2.target, null)
  assert.equal(fwd2.timeline.activeCheckpointId, null)
})

test('jumpToCheckpoint 跳到指定检查点；未知 id 返回 null', () => {
  const timeline = buildTimeline(3)
  const jump = jumpToCheckpoint(timeline, 'c0')
  assert.ok(jump)
  assert.equal(jump.target?.id, 'c0')
  assert.equal(jump.timeline.activeCheckpointId, 'c0')
  assert.equal(jumpToCheckpoint(timeline, 'missing'), null)
})

test('forkAtCheckpoint 丢弃该点之后的未来分支并清空游标', () => {
  const timeline = buildTimeline(4)
  const back = jumpToCheckpoint(timeline, 'c1') // 游标到 c1
  assert.equal(back?.target?.id, 'c1')

  const fork = forkAtCheckpoint(back!.timeline, 'c1')
  assert.deepEqual(
    fork.timeline.checkpoints.map((checkpoint) => checkpoint.id),
    ['c0', 'c1']
  )
  assert.deepEqual(
    fork.evicted.map((checkpoint) => checkpoint.id),
    ['c2', 'c3']
  )
  assert.equal(fork.timeline.activeCheckpointId, null)
})

test('appendCheckpoint 超出保留上限淘汰最旧的并上报', () => {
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

test('removeCheckpoint 删除并在删的是活动检查点时清空游标', () => {
  const timeline = jumpToCheckpoint(buildTimeline(3), 'c1')!.timeline
  const removed = removeCheckpoint(timeline, 'c1')
  assert.deepEqual(
    removed.checkpoints.map((checkpoint) => checkpoint.id),
    ['c0', 'c2']
  )
  assert.equal(removed.activeCheckpointId, null)
})

test('buildCheckpointLabel 折叠空白并截断；空文本回退时间戳', () => {
  assert.equal(buildCheckpointLabel('  hello   world  ', 0), 'hello world')
  assert.ok(buildCheckpointLabel('', Date.parse('2026-01-01T00:00:00Z')).startsWith('检查点'))
  // truncate 会附加省略号，长度上限 = maxChars + 省略号。
  assert.ok(buildCheckpointLabel('x'.repeat(100), 0).length <= 49)
})

test('reconcileCheckpointTimelineWithHead 无 headSnapshot 时清空游标', () => {
  const timeline = {
    checkpoints: [makeCheckpoint('c0', 0)],
    activeCheckpointId: 'c0',
  }
  const reconciled = reconcileCheckpointTimelineWithHead(timeline, null)
  assert.equal(reconciled.activeCheckpointId, null)
  assert.equal(reconcileCheckpointTimelineWithHead(timeline, { messages: [] }).activeCheckpointId, 'c0')
})

test('resolveCheckpointComposerUserMessage 按 messageCount 取边界用户消息', () => {
  const headMessages = [
    { id: 'u0', role: 'user', timestamp: 1, blocks: [] },
    { id: 'a0', role: 'assistant', timestamp: 2, blocks: [] },
    { id: 'u1', role: 'user', timestamp: 3, blocks: [] },
  ] satisfies ChatMessage[]

  assert.equal(
    resolveCheckpointComposerUserMessage(headMessages, makeCheckpoint('c1', 2))?.id,
    'u1'
  )
  assert.equal(
    resolveCheckpointComposerUserMessage(headMessages, makeCheckpoint('c0', 0))?.id,
    'u0'
  )
  assert.equal(
    resolveCheckpointComposerUserMessage(headMessages, makeCheckpoint('c2', 1)),
    null
  )
})
