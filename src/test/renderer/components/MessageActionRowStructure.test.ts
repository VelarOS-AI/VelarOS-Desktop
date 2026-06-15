/**
 * @test-meta
 * title: Message action row structure
 * summary: 渲染层 · 组件：聊天消息动作卡片保留可见底色，并用行级语义色渲染文件图标。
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

test('message action row keeps card chrome and row-scoped file icon color', () => {
  const componentSource = readRendererFile(
    'components/chat/conversation/actions/MessageActionRow.tsx'
  )
  const styleSource = readRendererFile(
    'styles/components/chat/conversation/actions/MessageActionRow.module.css'
  )

  assert.match(componentSource, /const ActionFileIconColor = 'var\(--icon-fg\)'/u)
  assert.match(componentSource, /<FileTypeIcon[^>]+color=\{ActionFileIconColor\}/su)
  assert.match(styleSource, /\.root\s*\{[^}]*border:\s*1px solid var\(--row-border\)/su)
  assert.match(styleSource, /\.root\s*\{[^}]*--message-action-file-blue:\s*#2563eb/su)
  assert.doesNotMatch(styleSource, /--message-action-file-blue-soft/u)
  assert.match(styleSource, /--row-border:\s*color-mix\(in srgb, var\(--icon-fg\) 18%, transparent\)/u)
  assert.match(styleSource, /\.iconWrap svg\s*\{[^}]*color:\s*var\(--icon-fg\)/su)
  assert.match(styleSource, /\.fileKindDocument\s*\{[^}]*--icon-fg:\s*var\(--message-action-file-blue\)/su)
  assert.match(styleSource, /\.fileKindDocument\s*\{[^}]*--row-border:\s*transparent/su)
  assert.match(styleSource, /\.fileKindText\s*\{[^}]*--icon-fg:\s*var\(--message-action-file-blue\)/su)
  assert.match(styleSource, /\.fileKindText\s*\{[^}]*--row-border:\s*transparent/su)
  assert.match(styleSource, /\.fileKindGeneric\s*\{[^}]*--icon-fg:\s*var\(--message-action-file-blue\)/su)
  assert.match(styleSource, /\.fileKindGeneric\s*\{[^}]*--row-border:\s*transparent/su)
  assert.doesNotMatch(styleSource, /\.fileKindDocument\s*\{[^}]*--row-bg:/su)
  assert.doesNotMatch(styleSource, /\.fileKindDocument\s*\{[^}]*--row-bg-hover:/su)
  assert.doesNotMatch(styleSource, /\.fileKindText\s*\{[^}]*--row-bg:/su)
  assert.doesNotMatch(styleSource, /\.fileKindText\s*\{[^}]*--row-bg-hover:/su)
  assert.doesNotMatch(styleSource, /\.fileKindGeneric\s*\{[^}]*--row-bg:/su)
  assert.doesNotMatch(styleSource, /\.fileKindGeneric\s*\{[^}]*--row-bg-hover:/su)
  assert.doesNotMatch(styleSource, /\.fileKindDocument\s*\{[^}]*--icon-fg:\s*var\(--status-blue\)/su)
  assert.doesNotMatch(styleSource, /\.fileKindDocument\s*\{[^}]*--icon-fg:\s*var\(--muted-foreground\)/su)
  assert.doesNotMatch(styleSource, /\.fileKindGeneric\s*\{[^}]*--icon-fg:\s*var\(--muted-foreground\)/su)
  assert.doesNotMatch(styleSource, /--row-bg:\s*color-mix\(in srgb, var\(--card\) 92%, color-mix\(in srgb, var\(--status-blue\) 6%, transparent\)\)/u)
  assert.doesNotMatch(styleSource, /\.revealButton\s*\{[^}]*opacity:\s*0/su)
  assert.doesNotMatch(styleSource, /\.revealButton\s*\{[^}]*pointer-events:\s*none/su)
  assert.doesNotMatch(styleSource, /\.root:hover \.revealButton/su)
})
