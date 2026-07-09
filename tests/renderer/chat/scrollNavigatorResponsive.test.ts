import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const ScrollNavigatorStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/conversation/layout/ChatScrollNavigator.module.css'
)
const ChatWindowStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/ChatWindow.module.css'
)

describe('chat scroll navigator responsive chrome', () => {
  test('hangs partially off the right edge when its conversation container is narrow', () => {
    const navigatorSource = readFileSync(ScrollNavigatorStylePath, 'utf8')
    const chatWindowSource = readFileSync(ChatWindowStylePath, 'utf8')

    expect(chatWindowSource).toContain('container-name: chat-conversation-body')
    expect(chatWindowSource).toContain('container-type: inline-size')
    expect(navigatorSource).toContain(
      '@container chat-conversation-body (max-width: 640px)'
    )
    expect(navigatorSource).toContain('--scroll-navigator-collapsed-visible-width: 30%')
    expect(navigatorSource).toContain('--scroll-navigator-collapsed-opacity')
    expect(navigatorSource).toContain(
      '--scroll-navigator-theme-color: var(--workbench-theme-color, var(--primary))'
    )
    expect(navigatorSource).toContain('--scroll-navigator-collapsed-background')
    expect(navigatorSource).toContain('var(--scroll-navigator-theme-color) 24%')
    expect(navigatorSource).toContain(
      'translateX(calc(100% - var(--scroll-navigator-collapsed-visible-width)))'
    )
    expect(navigatorSource).toContain('opacity: var(--scroll-navigator-collapsed-opacity)')
    expect(navigatorSource).toContain(
      'background: var(--scroll-navigator-collapsed-background)'
    )
    expect(navigatorSource).toContain('.rail:hover,')
    expect(navigatorSource).toContain('.root:focus-within .rail')
    expect(navigatorSource).toContain('translateX(0)')
    expect(navigatorSource).toContain('opacity: 1')
  })
})
