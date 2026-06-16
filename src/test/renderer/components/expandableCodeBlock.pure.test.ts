/**
 * @test-meta
 * title: 聊天代码块渐进展开
 * summary: 渲染层 · 聊天：验证长代码块只在完成后折叠，并按指数步长逐段展开。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  countCodeBlockLines,
  getNextVisibleCodeBlockLines,
  shouldCollapseCodeBlock,
  shouldShowCodeBlockCollapseButton,
} from '../../../renderer/src/utils/markdown/expandableCodeBlock.utils'

test('code block line counting ignores trailing fence newline', () => {
  assert.equal(countCodeBlockLines('const a = 1\nconst b = 2\n'), 2)
  assert.equal(countCodeBlockLines(''), 1)
})

test('short code blocks stay fully visible', () => {
  assert.equal(shouldCollapseCodeBlock({ totalLines: 12, visibleLines: 12 }), false)
  assert.equal(shouldCollapseCodeBlock({ totalLines: 13, visibleLines: 12 }), true)
})

test('streaming code blocks stay fully visible until the final render', () => {
  assert.equal(
    shouldCollapseCodeBlock({
      isStreaming: true,
      totalLines: 96,
      visibleLines: 12,
    }),
    false
  )
  assert.equal(
    shouldShowCodeBlockCollapseButton({
      isStreaming: true,
      totalLines: 96,
      visibleLines: 96,
    }),
    false
  )
  assert.equal(
    shouldCollapseCodeBlock({
      isStreaming: false,
      totalLines: 96,
      visibleLines: 12,
    }),
    true
  )
})

test('long code blocks expand exponentially until complete', () => {
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 96, visibleLines: 12 }), 24)
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 96, visibleLines: 24 }), 48)
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 96, visibleLines: 48 }), 96)
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 70, visibleLines: 48 }), 70)
})

test('collapse button appears only after an originally long code block is fully expanded', () => {
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 12, visibleLines: 12 }), false)
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 48, visibleLines: 30 }), false)
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 48, visibleLines: 48 }), true)
})

test('measured rendered lines keep undercounted code blocks expandable', () => {
  const undercountedBlock = {
    measuredTotalLines: 70,
    totalLines: 34,
    visibleLines: 34,
  }

  assert.equal(shouldCollapseCodeBlock(undercountedBlock), true)
  assert.equal(getNextVisibleCodeBlockLines(undercountedBlock), 68)
  assert.equal(shouldShowCodeBlockCollapseButton(undercountedBlock), false)
})
