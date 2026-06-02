/**
 * @test-meta
 * title: 聊天正文布局样式
 * summary: 渲染层 · 聊天：验证会话正文切换时不会触发位移动画。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))

const ChatWindowStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/ChatWindow.module.css'
)

function readMessageListInnerRule(): string {
  const styles = readFileSync(ChatWindowStylesPath, 'utf8')
  const match = styles.match(/\.messageListInner\s*\{(?<body>[^}]*)\}/)

  assert.ok(match?.groups?.body, 'expected .messageListInner rule to exist')

  return match.groups.body
}

test('message list content does not animate on session switches', () => {
  const messageListInnerRule = readMessageListInnerRule()

  assert.equal(
    /(^|[\s;])animation\s*:/.test(messageListInnerRule),
    false,
    'message list content should not run entrance animations while switching sessions'
  )
  assert.equal(
    /will-change\s*:[^;]*transform/.test(messageListInnerRule),
    false,
    'message list content should not reserve transform changes while switching sessions'
  )
})
