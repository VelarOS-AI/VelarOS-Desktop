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

const MessageBubbleStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
)

function readCssRule(className: string, stylesPath = ChatWindowStylesPath): string {
  const styles = readFileSync(stylesPath, 'utf8')
  const match = styles.match(new RegExp(`\\.${className}\\s*\\{(?<body>[^}]*)\\}`))

  assert.ok(match?.groups?.body, `expected .${className} rule to exist`)

  return match.groups.body
}

function readKeyframes(name: string, stylesPath = ChatWindowStylesPath): string {
  const styles = readFileSync(stylesPath, 'utf8')
  const match = styles.match(new RegExp(`@keyframes ${name}\\s*\\{(?<body>[\\s\\S]*?)\\}`))

  assert.ok(match?.groups?.body, `expected @keyframes ${name} to exist`)

  return match.groups.body
}

function assertNoTransformEntrance(ruleBody: string, label: string): void {
  assert.equal(
    /will-change\s*:[^;]*transform/.test(ruleBody),
    false,
    `${label} should not reserve transform changes on entrance`
  )
}

function assertOpacityOnlyKeyframes(keyframesBody: string, label: string): void {
  assert.equal(
    /transform\s*:/.test(keyframesBody),
    false,
    `${label} entrance animation should fade without positional drift`
  )
}

test('message list content does not animate on session switches', () => {
  const messageListInnerRule = readCssRule('messageListInner')

  assert.equal(
    /(^|[\s;])animation\s*:/.test(messageListInnerRule),
    false,
    'message list content should not run entrance animations while switching sessions'
  )
  assertNoTransformEntrance(messageListInnerRule, 'message list content')
})

test('chat pane and landing entrance animations fade without transform drift', () => {
  for (const className of ['chatPane', 'landingInner', 'inputDockInner'] as const) {
    assertNoTransformEntrance(readCssRule(className), `.${className}`)
  }

  for (const keyframeName of [
    'session-pane-enter',
    'session-content-enter',
    'session-input-enter',
  ] as const) {
    assertOpacityOnlyKeyframes(readKeyframes(keyframeName), `@keyframes ${keyframeName}`)
  }
})

test('message bubbles fade in without transform drift', () => {
  const messageBubbleRootRule = readCssRule('root', MessageBubbleStylesPath)

  assert.match(
    messageBubbleRootRule,
    /animation:\s*fade-in\b/,
    'message bubbles should use fade-in instead of rise-in to avoid vertical drift'
  )
  assertNoTransformEntrance(messageBubbleRootRule, 'message bubble root')
})
