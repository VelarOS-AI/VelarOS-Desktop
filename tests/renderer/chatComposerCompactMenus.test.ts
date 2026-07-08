import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function readCssBlock(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = new RegExp(`${escapedSelector}\\s*\\{[^}]*\\}`, 'u').exec(source)
  assert.ok(match, `missing CSS block for ${selector}`)
  return match[0]
}

test('compact chat composer shrinks add and model menus', () => {
  const chatComposer = readRepoFile('src/renderer/src/components/chat/composer/ChatComposer.tsx')
  const chatInput = readRepoFile('src/renderer/src/components/chat/composer/ChatInput.tsx')
  const toolbarLeading = readRepoFile(
    'src/renderer/src/components/chat/composer/ComposerToolbarLeading.tsx'
  )
  const addMenu = readRepoFile('src/renderer/src/components/chat/composer/ComposerAddMenu.tsx')
  const addMenuTypes = readRepoFile(
    'src/renderer/src/components/chat/composer/addMenu/composerAddMenu.types.ts'
  )
  const modelSelector = readRepoFile(
    'src/renderer/src/components/chat/composer/ComposerModelRunSelector.tsx'
  )
  const styles = readRepoFile('src/renderer/src/styles/components/chat/composer/ChatInput.module.css')

  assert.match(chatComposer, /<ComposerModelRunSelector[\s\S]*density=\{density\}/u)
  assert.match(chatInput, /<ComposerToolbarLeading[\s\S]*density=\{density\}/u)
  assert.match(toolbarLeading, /density\?: 'default' \| 'compact'/u)
  assert.match(toolbarLeading, /<ComposerAddMenu \{\.\.\.addMenuProps\} density=\{density\}/u)
  assert.match(addMenuTypes, /density\?: 'default' \| 'compact'/u)
  assert.match(addMenu, /composerMenuContentCompact/u)
  assert.match(modelSelector, /density\?: 'default' \| 'compact'/u)
  assert.match(modelSelector, /composerModelRunMenuContentCompact/u)
  assert.match(modelSelector, /composerModelRunMenuPrimaryCompact/u)
  assert.match(modelSelector, /data-open=\{optionalWhen\(open, 'true'\)\}/u)

  const compactAddMenuStyles = readCssBlock(styles, '.composerMenuContentCompact[data-slot=\'popover-content\']')
  const compactAddItemsStyles = readCssBlock(
    styles,
    '.composerMenuContentCompact :global(.velar-cascading-menu-item)'
  )
  const modelButtonHoverStyles = readCssBlock(
    styles,
    ".composerModelRunSelectorButton:is(:hover, :focus-visible, [data-open='true'])"
  )
  const compactModelContentStyles = readCssBlock(
    styles,
    '.composerModelRunMenuContentCompact[data-slot=\'popover-content\']'
  )
  const compactModelPrimaryStyles = readCssBlock(styles, '.composerModelRunMenuPrimaryCompact')
  const compactModelItemsStyles = readCssBlock(
    styles,
    '.composerModelRunMenuContentCompact :global(.velar-cascading-menu-item)'
  )

  assert.match(compactAddMenuStyles, /--chat-input-menu-primary-width:\s*10\.25rem/u)
  assert.match(compactAddMenuStyles, /--chat-input-menu-plugin-width:\s*8\.75rem/u)
  assert.match(compactAddItemsStyles, /min-height:\s*28px/u)
  assert.match(compactAddItemsStyles, /padding:\s*3px 7px/u)
  assert.match(modelButtonHoverStyles, /background:\s*var\(--background-muted\)/u)
  assert.match(compactModelContentStyles, /--cascading-menu-submenu-width:\s*13rem/u)
  assert.match(compactModelPrimaryStyles, /width:\s*12\.5rem/u)
  assert.match(compactModelPrimaryStyles, /padding:\s*4px/u)
  assert.match(compactModelItemsStyles, /min-height:\s*28px/u)
  assert.match(compactModelItemsStyles, /padding:\s*3px 7px/u)
})
