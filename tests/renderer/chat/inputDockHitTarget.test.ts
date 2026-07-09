import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const ChatWindowStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/ChatWindow.module.css'
)
const ChatConversationPanePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/conversation/layout/ChatConversationPane.tsx'
)

function readSelectorBlock(source: string, selector: string): string {
  const match = new RegExp(`${selector.replaceAll('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(source)

  return match?.[1] ?? ''
}

describe('chat input dock hit target', () => {
  test('keeps composer dock padding transparent to pointer events', () => {
    const styleSource = readFileSync(ChatWindowStylePath, 'utf8')
    const paneSource = readFileSync(ChatConversationPanePath, 'utf8')

    expect(readSelectorBlock(styleSource, '.inputDock')).toContain('pointer-events-none')
    expect(readSelectorBlock(styleSource, '.inputDockInner')).toContain('pointer-events-none')
    expect(readSelectorBlock(styleSource, '.inputDockSurface')).toContain('pointer-events-auto')
    expect(paneSource).toContain('<div className={styles.inputDockSurface}>{composer}</div>')
  })
})
