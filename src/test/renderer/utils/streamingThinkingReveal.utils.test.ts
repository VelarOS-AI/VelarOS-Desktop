/**
 * @test-meta
 * title: 思考文本逐字显示
 * summary: 渲染层 · 工具函数：思考过程流式文本按字符逐步显现。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveStreamingRevealStepCharacters } from '../../../renderer/src/utils/streaming/streamingRevealPacing.utils'
import {
  alignStreamingRevealText as alignStreamingThinkingRevealText,
  takeNextStreamingRevealText as takeNextStreamingThinkingRevealText,
} from '../../../renderer/src/utils/streaming/streamingRevealText.utils'

test('thinking reveal advances one character when a whole reasoning chunk arrives', () => {
  const target = '检查当前目标状态。'

  assert.equal(takeNextStreamingThinkingRevealText('', target), '检')
  assert.equal(takeNextStreamingThinkingRevealText('检', target), '检查')
  assert.equal(takeNextStreamingThinkingRevealText('检查', target), '检查当')
})

test('thinking reveal treats unicode code points as one displayed character', () => {
  const target = '✅ done'

  assert.equal(takeNextStreamingThinkingRevealText('', target), '✅')
  assert.equal(takeNextStreamingThinkingRevealText('✅', target), '✅ ')
})

test('thinking reveal accelerates when the visible text falls behind', () => {
  const target = '思'.repeat(200)
  const stepCharacters = resolveStreamingRevealStepCharacters(target.length)

  assert.equal(stepCharacters, 4)
  assert.equal(takeNextStreamingThinkingRevealText('', target).length, stepCharacters)
})

test('thinking reveal alignment keeps already visible prefixes and trims replaced text', () => {
  assert.equal(alignStreamingThinkingRevealText('检查当', '检查当前目标状态。'), '检查当')
  assert.equal(alignStreamingThinkingRevealText('检查旧内容', '检查当前目标状态。'), '检查')
})
