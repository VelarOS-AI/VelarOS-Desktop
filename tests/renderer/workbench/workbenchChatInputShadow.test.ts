import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const ChatInputPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/ChatInput.tsx'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench chat input chrome', () => {
  test('keeps the composer box shadow while removing the focused textarea ring', () => {
    const chatInputSource = readFileSync(ChatInputPath, 'utf8')
    const workbenchCss = readFileSync(WorkbenchStylePath, 'utf8')

    expect(chatInputSource).toContain('data-chat-input-root="true"')
    expect(workbenchCss).not.toContain(
      ".workbenchChatBody :global([data-chat-input-root='true']) {\n  box-shadow: none;"
    )
    expect(workbenchCss).toContain(
      ".workbenchChatBody :global([data-chat-input-root='true']) :global(.velar-textarea:focus-visible)"
    )
    expect(workbenchCss).toContain('box-shadow: none;')
  })
})
