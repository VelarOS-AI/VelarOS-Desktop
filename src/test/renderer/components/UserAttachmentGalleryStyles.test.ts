/**
 * @test-meta
 * title: User attachment file chip styles
 * summary: 渲染层 · 用户消息附件：文件 chip 保留蓝色语义底色和蓝色文件图标。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('file attachments use a blue surface and blue icon instead of muted gray', () => {
  const styles = readRendererFile('styles/components/chat/conversation/bubbles/MessageBubble.module.css')
  const chipRule = readRule(styles, '.userFileChip')
  const iconRule = readRule(styles, '.userFileIcon')

  assert.match(chipRule, /background:\s*color-mix\(in srgb, var\(--status-blue\) 10%, var\(--card\)\)/u)
  assert.match(chipRule, /border:\s*1px solid color-mix\(in srgb, var\(--status-blue\) 24%, transparent\)/u)
  assert.match(iconRule, /color:\s*var\(--status-blue\)/u)
  assert.doesNotMatch(iconRule, /foreground-secondary/u)
})
