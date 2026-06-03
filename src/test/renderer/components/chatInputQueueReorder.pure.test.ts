/**
 * @test-meta
 * title: 输入队列拖拽排序
 * summary: 渲染层 · 组件：验证引导队列拖拽手柄把落点转换为现有上下移动操作。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveQueuedDraftDragMoves } from '../../../renderer/src/components/chat/composer/chatInputQueueReorder.pure'

test('dragging a queued draft after a later item resolves repeated down moves', () => {
  assert.deepEqual(resolveQueuedDraftDragMoves(['a', 'b', 'c', 'd'], 'a', 'c', 'after'), [
    { direction: 'down', id: 'a' },
    { direction: 'down', id: 'a' },
  ])
})

test('dragging a queued draft before an earlier item resolves repeated up moves', () => {
  assert.deepEqual(resolveQueuedDraftDragMoves(['a', 'b', 'c', 'd'], 'd', 'b', 'before'), [
    { direction: 'up', id: 'd' },
    { direction: 'up', id: 'd' },
  ])
})

test('dragging onto itself or an adjacent stable position does not move', () => {
  assert.deepEqual(resolveQueuedDraftDragMoves(['a', 'b', 'c'], 'b', 'b', 'after'), [])
  assert.deepEqual(resolveQueuedDraftDragMoves(['a', 'b', 'c'], 'b', 'a', 'after'), [])
})
