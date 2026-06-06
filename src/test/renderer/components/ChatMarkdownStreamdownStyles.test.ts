/**
 * @test-meta
 * title: 聊天 Streamdown 块样式
 * summary: 渲染层 · 聊天：验证消息 markdown 对 Streamdown 块级节点有稳定局部覆盖。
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

function readMessageBubbleStyles(): string {
  return readFileSync(MessageBubbleStylesPath, 'utf8')
}

function assertHasStreamdownRule(styles: string, nodeName: string): void {
  assert.match(
    styles,
    new RegExp(`data-streamdown=['"]${nodeName}['"]`, 'u'),
    `expected Streamdown ${nodeName} node to be styled`
  )
}

test('chat markdown overrides Streamdown block nodes with compact local styling', () => {
  const styles = readMessageBubbleStyles()

  for (const nodeName of [
    'heading-1',
    'unordered-list',
    'ordered-list',
    'inline-code',
    'code-block',
    'code-block-header',
    'code-block-actions',
    'code-block-copy-button',
    'code-block-body',
    'blockquote',
    'horizontal-rule',
    'table-wrapper',
    'table-header-cell',
    'table-cell',
  ]) {
    assertHasStreamdownRule(styles, nodeName)
  }

  assert.match(styles, /data-streamdown=['"]code-block['"][\s\S]*padding\s*:\s*0\s*!important/u)
  assert.match(styles, /data-streamdown=['"]code-block['"][\s\S]*gap\s*:\s*0\s*!important/u)
  assert.match(styles, /data-streamdown=['"]code-block-header['"][\s\S]*height\s*:\s*[\d.]+rem/u)
  assert.match(
    styles,
    /data-streamdown=['"]code-block-actions['"][\s\S]*background\s*:\s*transparent/u
  )
  assert.match(styles, /data-streamdown=['"]code-block-copy-button['"][\s\S]*svg/u)
  assert.match(styles, /pre\s*>\s*code\s*>\s*span[\s\S]*display\s*:\s*block/u)
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*border-radius\s*:\s*var\(--ui-radius-control\)\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*box-shadow\s*:[\s\S]*color-mix\(in srgb,\s*var\(--foreground\)\s*4%,\s*transparent\)/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*>\s*:global\(div:not\(\.flex\)\)[\s\S]*padding\s*:\s*0\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*>\s*:global\(div\.flex\)[\s\S]*display\s*:\s*none\s*!important/u
  )
  assert.doesNotMatch(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]:hover[\s\S]*opacity\s*:\s*1\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]\s*tr:hover\s*td[\s\S]*background\s*:\s*color-mix\(in srgb,\s*var\(--secondary\)\s*45%,\s*transparent\)\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]\s*table[\s\S]*margin\s*:\s*0\s*!important/u
  )
})

test('chat markdown reserves horizontal shadow gutter without changing content width', () => {
  const styles = readMessageBubbleStyles()

  assert.match(styles, /\.markdownContent\s*\{[\s\S]*--markdown-content-shadow-gutter\s*:/u)
  assert.match(
    styles,
    /\.markdownContent\s*\{[\s\S]*margin-inline\s*:\s*calc\(var\(--markdown-content-shadow-gutter\)\s*\*\s*-1\)/u
  )
  assert.match(
    styles,
    /\.markdownContent\s*\{[\s\S]*padding-inline\s*:\s*var\(--markdown-content-shadow-gutter\)/u
  )
})

test('chat markdown exposes file and web link affordance styles', () => {
  const styles = readMessageBubbleStyles()

  assert.match(styles, /\.markdownFileLink/u)
  assert.match(styles, /\.markdownFileLink[\s\S]*color\s*:\s*var\(--status-blue\)/u)
  assert.match(styles, /\.markdownWebLinkGroup/u)
  assert.match(styles, /\.markdownExternalOpenButton/u)
  assert.match(styles, /\.markdownExternalOpenIcon/u)
})
