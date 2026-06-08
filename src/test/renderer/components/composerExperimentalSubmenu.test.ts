/**
 * @test-meta
 * title: Composer 实验功能子菜单
 * summary: 验证实验能力从主面板迁入独立级联子菜单，并在状态 hook 中注册 submenu id
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { MessageKey } from '../../../renderer/src/i18n'
import { readMessage } from '../../../renderer/src/i18n/core/i18n.shared'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerAddMenuSubmenuSectionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuSubmenuSections.tsx'
)
const UseComposerAddMenuStatePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/composer/useComposerAddMenuState.ts'
)
const ChatInputTypesPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/chatInputTypes.ts'
)

test('experimental submenu id is registered across composer menu state', () => {
  const chatInputTypes = readFileSync(ChatInputTypesPath, 'utf8')
  const addMenuState = readFileSync(UseComposerAddMenuStatePath, 'utf8')

  assert.match(chatInputTypes, /'experimental'/u)
  assert.match(addMenuState, /submenuId === 'experimental'/u)
})

test('primary panel exposes experimental submenu trigger with localized label', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.match(source, /label=\{t\('chat\.composerExperimentalFeatures'\)\}/u)
  assert.match(source, /help=\{t\('chat\.composerExperimentalFeaturesHint'\)\}/u)
  assert.match(source, /showExperimentalSubmenu/u)
  assert.match(source, /disabled=\{disabled \|\| !canUseExperimentalFeatures\}/u)
})

test('experimental submenu section renders orchestrator and workspace sandbox toggles', () => {
  const source = readFileSync(ComposerAddMenuSubmenuSectionsPath, 'utf8')

  assert.match(source, /activeSubmenuId === 'experimental'/u)
  assert.match(source, /header=\{t\('chat\.composerExperimentalFeatures'\)\}/u)
  assert.match(source, /data-plugin-id="orchestrator"/u)
  assert.match(source, /data-plugin-id="workspace-sandbox"/u)
  assert.match(source, /disabled=\{disabled \|\| !canUseExperimentalFeatures\}/u)
})

test('experimental submenu switch rows avoid primary-panel leaf hover handlers', () => {
  const source = readFileSync(ComposerAddMenuSubmenuSectionsPath, 'utf8')
  const experimentalSection = source.slice(
    source.indexOf("activeSubmenuId === 'experimental'"),
    source.indexOf("activeSubmenuId === 'run-profile'")
  )

  assert.doesNotMatch(experimentalSection, /getLeafItemProps/u)
  assert.match(experimentalSection, /className=\{menu\.classes\.item\}/u)
})

test('experimental submenu copy resolves in supported locales', () => {
  const keys = [
    'chat.composerExperimentalFeatures',
    'chat.composerExperimentalFeaturesHint',
  ] as const satisfies MessageKey[]

  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const key of keys) {
      const message = readMessage(locale, key)
      assert.notEqual(message, key)
      assert.notEqual(message.trim(), '')
    }
  }
})
