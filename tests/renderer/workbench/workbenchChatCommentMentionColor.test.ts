import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  resolveComposerChipTintedPreset,
  TintedSurfaceAccentHex,
  TintedSurfaceBackgroundHex,
} from '../../../src/renderer/src/utils/style/tintedSurfacePresets'

const ChatInputCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/composer/ChatInput.module.css'
)
const CommentMentionMenuCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/composer/ComposerCommentMentionMenu.module.css'
)
const WorkbenchStylePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('workbench chat comment mention colors', () => {
  test('keeps unselected comments clear and uses orange for hover and selection', () => {
    const chatInputCss = readFileSync(ChatInputCssPath, 'utf8')
    const mentionMenuCss = readFileSync(CommentMentionMenuCssPath, 'utf8')
    const workbenchCss = readFileSync(WorkbenchStylePath, 'utf8')
    const itemBlock = mentionMenuCss.match(/\.item\s*\{[^}]+\}/u)?.[0] ?? ''
    const highlightedBlock = mentionMenuCss.match(/\.itemHighlighted\s*\{[^}]+\}/u)?.[0] ?? ''
    const selectedBlock = mentionMenuCss.match(/\.itemSelected\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(chatInputCss).toContain('--chat-input-comment-mention-bg: transparent;')
    expect(chatInputCss).toContain(
      '--chat-input-comment-mention-selected-bg: var(--chat-input-comment-accent-strong);'
    )
    expect(itemBlock).toContain('background: var(--chat-input-comment-mention-bg, transparent)')
    expect(highlightedBlock).toContain('--chat-input-comment-mention-hover-bg')
    expect(selectedBlock).toContain('--chat-input-comment-mention-selected-bg')
    expect(mentionMenuCss.indexOf('.itemHighlighted')).toBeLessThan(
      mentionMenuCss.indexOf('.itemSelected')
    )
    expect(workbenchCss).toContain('--chat-input-comment-mention-bg: transparent;')
    expect(workbenchCss).toContain(
      '--chat-input-comment-mention-selected-bg: var(--chat-input-comment-accent-strong);'
    )
    expect(chatInputCss).toContain(".activePluginChip[data-plugin-id='workbench-comment']")
    expect(chatInputCss).toContain('--composer-plugin-bg: var(--chat-input-comment-accent-strong);')
    expect(chatInputCss).toContain('color: var(--chat-input-comment-accent);')
    expect(chatInputCss).toContain('background: var(--chat-input-comment-accent-soft);')
  })

  test('resolves attached comment chips to the orange tinted preset', () => {
    expect(resolveComposerChipTintedPreset({ chipDataPluginId: 'workbench-comment' })).toEqual({
      accent: TintedSurfaceAccentHex.orange,
      background: TintedSurfaceBackgroundHex.taskSoft,
    })
  })
})
