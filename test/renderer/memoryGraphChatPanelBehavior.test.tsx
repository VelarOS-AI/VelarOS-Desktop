import { expect, test } from 'bun:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { StaticI18nProvider } from '../../src/renderer/src/i18n'
import {
  MemoryGraphChatPanel,
  resolveMemoryGraphChatExpanded,
} from '../../src/renderer/src/features/memory/graph/MemoryGraphChatPanel'

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => null,
    setItem: () => undefined,
  },
})

function renderPanel(
  override: Partial<Parameters<typeof MemoryGraphChatPanel>[0]> = {}
): string {
  return renderToStaticMarkup(
    createElement(
      StaticI18nProvider,
      { locale: 'zh-CN' },
      createElement(MemoryGraphChatPanel, {
        messages: [],
        sessionId: 'memory-session',
        isStreaming: false,
        initError: '初始化失败',
        note: '',
        setNote: () => undefined,
        chatEndRef: { current: null },
        composerRef: { current: null },
        placeholder: '问一句',
        isChatCollapsed: true,
        isChatExpanded: false,
        hasChatActivity: true,
        sessionReady: true,
        onSend: () => undefined,
        onStop: () => undefined,
        onChatExpandedChange: () => undefined,
        ...override,
      })
    )
  )
}

test('collapsed memory graph chat hides messages and shows the left reopen button', () => {
  const markup = renderPanel()

  expect(markup).not.toContain('mg-chat-messages')
  expect(markup).toContain('aria-label="打开记忆聊天"')
})

test('expanded memory graph chat renders the close button in the messages panel', () => {
  const markup = renderPanel({ isChatCollapsed: false, isChatExpanded: true })

  expect(markup).toContain('mg-chat-messages')
  expect(markup).toContain('aria-label="关闭记忆聊天"')
})

test('memory graph chat stays collapsed until the user reopens it or send clears the collapsed state', () => {
  expect(
    resolveMemoryGraphChatExpanded({
      userCollapsed: true,
      hasChatActivity: false,
      note: '',
    })
  ).toBe(false)

  expect(
    resolveMemoryGraphChatExpanded({
      userCollapsed: true,
      hasChatActivity: true,
      note: '继续整理',
    })
  ).toBe(false)

  expect(
    resolveMemoryGraphChatExpanded({
      userCollapsed: false,
      hasChatActivity: true,
      note: '',
    })
  ).toBe(true)

  expect(
    resolveMemoryGraphChatExpanded({
      userCollapsed: false,
      hasChatActivity: false,
      note: '继续整理',
    })
  ).toBe(true)
})
