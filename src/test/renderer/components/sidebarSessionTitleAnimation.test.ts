/**
 * @test-meta
 * title: 侧边栏标题动画状态机
 * summary: 渲染层 · 侧边栏：验证标题切换按文字内容逐字清除、逐字输入，避免光标扫完整个容器。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSidebarSessionTitleAnimationFrames,
  getSidebarSessionTitleAnimationStepMs,
} from '../../../renderer/src/components/shell/sidebar/sidebarSessionTitleAnimation.pure'

test('title animation deletes the previous text before typing the next text', () => {
  const frames = buildSidebarSessionTitleAnimationFrames('你好', '标题')

  assert.deepEqual(
    frames.map((frame) => frame.text),
    ['你好', '你', '', '标', '标题']
  )
  assert.deepEqual(
    frames.map((frame) => frame.phase),
    ['clear', 'clear', 'type', 'type', 'done']
  )
  assert.deepEqual(
    frames.map((frame) => frame.caretVisible),
    [true, true, true, true, false]
  )
})

test('title animation keeps a short stable cadence without width scanning', () => {
  assert.equal(getSidebarSessionTitleAnimationStepMs('短标题'), 42)
  assert.equal(getSidebarSessionTitleAnimationStepMs('这是一个很长的标题会被加速处理'), 26)
})
