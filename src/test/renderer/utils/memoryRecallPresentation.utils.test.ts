/**
 * @test-meta
 * title: 召回记忆展示文本
 * summary: 渲染层 · 工具：验证召回记忆卡片标题去掉重复来源前缀。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { formatRecalledMemoryCardTitle } from '../../../renderer/src/utils/chat/memoryRecallPresentation.utils'

test('recalled memory card title removes duplicated localized source prefix', () => {
  assert.equal(formatRecalledMemoryCardTitle('项目： AgentTest', '项目'), 'AgentTest')
  assert.equal(formatRecalledMemoryCardTitle('Project: AgentTest', 'Project'), 'AgentTest')
  assert.equal(formatRecalledMemoryCardTitle('AgentTest', '项目'), 'AgentTest')
})

test('recalled memory card title keeps original text when stripping would empty it', () => {
  assert.equal(formatRecalledMemoryCardTitle('项目：', '项目'), '项目：')
})
