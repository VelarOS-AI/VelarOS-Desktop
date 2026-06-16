/**
 * @test-meta
 * title: 聊天代码块展开样式
 * summary: 渲染层 · 聊天：验证长代码块展开蒙层和按钮样式存在。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const MessageBubbleStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
)
const MessageMarkdownBlocksPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx'
)
const MessageMarkdownComponentsPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/messages/useMessageMarkdownComponents.tsx'
)

function readMessageBubbleStyles(): string {
  return readFileSync(MessageBubbleStylesPath, 'utf8')
}

function readMessageMarkdownBlocksSource(): string {
  return readFileSync(MessageMarkdownBlocksPath, 'utf8')
}

function readMessageMarkdownComponentsSource(): string {
  return readFileSync(MessageMarkdownComponentsPath, 'utf8')
}

test('expandable code block affordance uses a clickable overlay and double-chevron icon', () => {
  const source = readMessageMarkdownComponentsSource()

  assert.match(source, /CaretDoubleDownIcon/u)
  assert.match(source, /CaretDoubleUpIcon/u)
  assert.doesNotMatch(source, /<CaretDownIcon/u)
  assert.match(
    source,
    /<button[\s\S]*className=\{styles\.expandableCodeBlockOverlay\}[\s\S]*onClick=\{\(\) => setVisibleLines\(nextVisibleLines\)\}/u
  )
  assert.match(
    source,
    /className=\{styles\.expandableCodeBlockCollapseButton\}[\s\S]*onClick=\{\(\) => setVisibleLines\(EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES\)\}/u
  )
  assert.doesNotMatch(source, /<div className=\{styles\.expandableCodeBlockOverlay\}/u)
})

test('streaming markdown wires code block expansion through the streaming state', () => {
  const componentSource = readMessageMarkdownComponentsSource()
  const blocksSource = readMessageMarkdownBlocksSource()

  assert.match(componentSource, /function MarkdownPreWithExpandableCode\([\s\S]*isStreaming/u)
  assert.match(componentSource, /<ExpandableCodeBlockFrame[\s\S]*isStreaming=\{isStreaming\}/u)
  assert.match(componentSource, /shouldCollapseCodeBlock\(\{[\s\S]*isStreaming/u)
  assert.match(componentSource, /shouldShowCodeBlockCollapseButton\(\{[\s\S]*isStreaming/u)
  assert.match(blocksSource, /useMessageMarkdownComponents\([\s\S]*isStreaming:\s*animateText/u)
})

test('expandable code block styles include clipping, gradient overlay, and action button', () => {
  const styles = readMessageBubbleStyles()

  assert.match(styles, /\.expandableCodeBlock[\s\S]*position\s*:\s*relative/u)
  assert.match(
    styles,
    /\.expandableCodeBlock\[data-collapsed=['"]true['"]\][\s\S]*max-height\s*:\s*var\(--chat-code-block-visible-height\)/u
  )
  assert.match(styles, /\.expandableCodeBlockOverlay[\s\S]*linear-gradient/u)
  assert.match(styles, /\.expandableCodeBlockOverlay[\s\S]*cursor\s*:\s*pointer/u)
  assert.match(styles, /\.expandableCodeBlockOverlay[\s\S]*pointer-events\s*:\s*auto/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*pointer-events\s*:\s*auto/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*width\s*:\s*30px/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*padding\s*:\s*0/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*border\s*:\s*0/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*background\s*:\s*transparent/u)
  assert.match(styles, /\.expandableCodeBlockButton[\s\S]*box-shadow\s*:\s*none/u)
  assert.match(styles, /\.expandableCodeBlockCollapseSlot[\s\S]*display\s*:\s*flex/u)
  assert.match(styles, /\.expandableCodeBlockCollapseButton[\s\S]*cursor\s*:\s*pointer/u)
  assert.match(styles, /\.expandableCodeBlockCollapseButton[\s\S]*background\s*:\s*transparent/u)
  assert.match(styles, /\.expandableCodeBlockCollapseButton[\s\S]*border\s*:\s*0/u)
  assert.match(styles, /\.expandableCodeBlockCollapseButton[\s\S]*border-radius\s*:\s*0/u)
  assert.match(styles, /\.expandableCodeBlockCollapseButton[\s\S]*box-shadow\s*:\s*none/u)
})
