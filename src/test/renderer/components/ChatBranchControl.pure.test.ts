/**
 * @test-meta
 * title: 分支控制纯函数
 * summary: 渲染层 · 组件：验证分支时间线派生顺序与不可变输入约束。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { mapBranchTimelineLatestFirst } from '../../../renderer/src/components/chat/ChatBranchControl.pure'

test('branch timeline maps checkpoints latest-first without mutating source order', () => {
  const checkpoints = [{ id: 'old' }, { id: 'middle' }, { id: 'latest' }]
  const sourceIndexes: number[] = []

  const ordered = mapBranchTimelineLatestFirst(checkpoints, (checkpoint, sourceIndex) => {
    sourceIndexes.push(sourceIndex)
    return checkpoint.id
  })

  assert.deepEqual(ordered, ['latest', 'middle', 'old'])
  assert.deepEqual(sourceIndexes, [2, 1, 0])
  assert.deepEqual(checkpoints.map((checkpoint) => checkpoint.id), ['old', 'middle', 'latest'])
})
