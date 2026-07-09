import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const chatInputStylesPath = resolve(
  import.meta.dir,
  '../../renderer/src/styles/components/chat/composer/ChatInput.module.css'
)

function readCssRuleBlock(selector: string): string {
  const source = readFileSync(chatInputStylesPath, 'utf8')
  const ruleStart = source.indexOf(`${selector} {`)
  expect(ruleStart).toBeGreaterThanOrEqual(0)

  const bodyStart = source.indexOf('{', ruleStart)
  expect(bodyStart).toBeGreaterThanOrEqual(0)

  let depth = 0
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    if (char === '}') depth -= 1
    if (depth === 0) return source.slice(bodyStart + 1, index)
  }

  throw new Error(`Unclosed CSS rule for ${selector}`)
}

describe('chat input primary action style', () => {
  test('keeps the send action aligned to the compact toolbar button size', () => {
    const activeToolbarIconRule = readCssRuleBlock(
      `.toolbarRight .sendButton.active:global(.velar-button-size-icon),
.toolbarRight .sendButton.active:global(.velar-button-size-icon-sm)`
    )
    const submittingToolbarIconRule = readCssRuleBlock(
      `.toolbarRight .sendButton.submitting:global(.velar-button-size-icon),
.toolbarRight .sendButton.submitting:global(.velar-button-size-icon-sm)`
    )
    const disabledToolbarIconRule = readCssRuleBlock(
      `.toolbarRight .sendButton.disabled:global(.velar-button-size-icon),
.toolbarRight .sendButton.disabled:global(.velar-button-size-icon-sm)`
    )

    for (const rule of [
      activeToolbarIconRule,
      submittingToolbarIconRule,
      disabledToolbarIconRule,
    ]) {
      expect(rule).toContain('width: var(--chat-input-toolbar-button-size)')
      expect(rule).toContain('height: var(--chat-input-toolbar-button-size)')
    }

    const activeHoverRule = readCssRuleBlock(
      `.toolbarRight .sendButton.active:hover:not(:disabled),
.toolbarRight .sendButton.active:global(.velar-button-size-icon:hover:not(:disabled)),
.toolbarRight .sendButton.active:global(.velar-button-size-icon-sm:hover:not(:disabled))`
    )

    expect(activeHoverRule).toContain('box-shadow: 0 8px 20px rgba(var(--primary-rgb), 0.22)')
  })

  test('keeps the stop action styled like the filled chat-page primary action', () => {
    const rootRule = readCssRuleBlock('.root')
    const stopRule = readCssRuleBlock('.stopButton')
    const iconRule = readCssRuleBlock('.stopButtonIcon')
    const toolbarIconRule = readCssRuleBlock(
      '.toolbarRight .stopButton:global(.velar-button-size-icon)'
    )

    expect(rootRule).toContain('--chat-input-stop-bg: var(--chat-input-send-active)')
    expect(rootRule).toContain('--chat-input-stop-fg: var(--primary-foreground)')
    expect(stopRule).toContain('background: var(--chat-input-stop-bg)')
    expect(stopRule).toContain('color: var(--chat-input-stop-fg)')
    expect(stopRule).toContain('box-shadow: 0 8px 18px rgba(var(--primary-rgb), 0.18)')
    expect(toolbarIconRule).toContain('width: var(--chat-input-toolbar-button-size)')
    expect(toolbarIconRule).toContain('height: var(--chat-input-toolbar-button-size)')
    expect(iconRule).toContain('background: currentColor')
  })
})
