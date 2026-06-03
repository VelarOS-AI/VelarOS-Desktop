/**
 * @test-meta
 * title: 聊天代码块渐进展开
 * summary: 渲染层 · 聊天：验证长代码块默认折叠并按固定步长逐段展开。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  countCodeBlockLines,
  getNextVisibleCodeBlockLines,
  shouldShowCodeBlockCollapseButton,
  shouldCollapseCodeBlock,
} from '../../../renderer/src/components/chat/conversation/markdown/expandableCodeBlock.pure'

test('code block line counting ignores trailing fence newline', () => {
  assert.equal(countCodeBlockLines('const a = 1\nconst b = 2\n'), 2)
  assert.equal(countCodeBlockLines(''), 1)
})

test('short code blocks stay fully visible', () => {
  assert.equal(shouldCollapseCodeBlock({ totalLines: 12, visibleLines: 12 }), false)
  assert.equal(shouldCollapseCodeBlock({ totalLines: 13, visibleLines: 12 }), true)
})

test('long code blocks expand in visible line increments until complete', () => {
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 48, visibleLines: 12 }), 30)
  assert.equal(getNextVisibleCodeBlockLines({ totalLines: 48, visibleLines: 30 }), 48)
})

test('collapse button appears only after an originally long code block is fully expanded', () => {
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 12, visibleLines: 12 }), false)
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 48, visibleLines: 30 }), false)
  assert.equal(shouldShowCodeBlockCollapseButton({ totalLines: 48, visibleLines: 48 }), true)
})
