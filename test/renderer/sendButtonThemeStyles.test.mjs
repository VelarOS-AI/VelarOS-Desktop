/**
 * @test-meta
 * title: Theme-derived send button styles
 * summary: Guards chat and memory send buttons so their backgrounds and motion derive from the active theme color.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path) {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function cssBlock(css, selector) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = css.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))
  assert.ok(match?.groups?.body, `Expected CSS block for ${selector}`)
  return match.groups.body
}

const memoryChatPanelSource = source(
  'src/renderer/src/features/memory/graph/MemoryGraphChatPanel.tsx'
)
const memoryGraphStylesSource = source(
  'src/renderer/src/features/memory/graph/MemoryGraphStyles.tsx'
)
const memoryGraphChatCss = source(
  'src/renderer/src/styles/features/memory/MemoryGraphChat.module.css'
)
const chatInputCss = source('src/renderer/src/styles/components/chat/composer/ChatInput.module.css')

test('memory graph send button uses theme-color motion without liquid layers', () => {
  assert.doesNotMatch(memoryChatPanelSource, /chatSendButtonLiquid|chatSendLiquid/u)
  assert.doesNotMatch(memoryGraphChatCss, /chatSendLiquid|chatSendLiquidSlosh/u)
  assert.doesNotMatch(memoryGraphChatCss, /memory-page-(violet|rose|amber|stone)/u)

  assert.match(
    memoryGraphChatCss,
    /\.chatSendButtonSend::after\s*\{[^}]*conic-gradient[^}]*var\(--memory-page-ui-accent/su
  )
  const hoverFillRule = cssBlock(memoryGraphChatCss, '.chatSendButtonSend::before')
  assert.match(hoverFillRule, /inset:\s*0;/u)
  assert.match(memoryGraphChatCss, /@keyframes chatSendThemeOrbit/u)
  assert.match(
    memoryGraphChatCss,
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.chatSendButtonSend::after\s*\{[^}]*animation:\s*none/su
  )

  const sendRule = cssBlock(memoryGraphStylesSource, '.mg-chat-send-button')
  assert.match(sendRule, /--memory-graph-send-accent:\s*var\(--memory-page-ui-accent/u)
  assert.doesNotMatch(sendRule, /memory-page-(violet|rose|amber|stone)/u)
})

test('chat composer send button backgrounds derive from the primary theme color', () => {
  assert.match(chatInputCss, /--chat-input-send-active:\s*var\(--primary\);/u)
  assert.match(
    chatInputCss,
    /--chat-input-send-hover:\s*color-mix\(in srgb,\s*var\(--primary\)/u
  )
  assert.match(
    chatInputCss,
    /--chat-input-send-submitting:\s*color-mix\(in srgb,\s*var\(--primary\)/u
  )
  assert.match(chatInputCss, /--chat-input-send-disabled:\s*rgba\(var\(--primary-rgb\),/u)
  assert.doesNotMatch(chatInputCss, /--chat-input-send-(?:idle|hover|disabled):\s*var\(--status-blue/u)

  assert.match(
    chatInputCss,
    /\.sendButton\.active\s*\{[^}]*background:\s*var\(--chat-input-send-active\);/su
  )
  assert.match(
    chatInputCss,
    /\.toolbarRight \.sendButton\.active:global\(\.velar-button-size-icon\),[\s\S]*?\.toolbarRight \.sendButton\.active:global\(\.velar-button-size-icon-sm\)\s*\{[^}]*background:\s*var\(--chat-input-send-active\);/su
  )
  assert.match(
    chatInputCss,
    /\.sendButton\.submitting\s*\{[^}]*background:\s*var\(--chat-input-send-submitting\);/su
  )
})
