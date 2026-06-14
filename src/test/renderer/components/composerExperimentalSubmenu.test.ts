/**
 * @test-meta
 * title: Composer 实验功能菜单移除
 * summary: 验证实验能力不再注册为聊天添加菜单入口，插件子菜单保留为可达入口。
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

test('experimental submenu id is removed while plugin submenu remains available', () => {
  const chatInputTypes = readFileSync(ChatInputTypesPath, 'utf8')
  const addMenuState = readFileSync(UseComposerAddMenuStatePath, 'utf8')

  assert.doesNotMatch(chatInputTypes, /'experimental'/u)
  assert.doesNotMatch(addMenuState, /submenuId === 'experimental'/u)
  assert.doesNotMatch(addMenuState, /submenuId === 'tests'/u)
  assert.match(addMenuState, /submenuId === 'quick-prompts'/u)
  assert.match(addMenuState, /submenuId === 'plugins'/u)
  assert.match(addMenuState, /submenuId === 'skills'/u)
})

test('primary panel no longer exposes experimental submenu trigger', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.doesNotMatch(source, /composerExperimentalFeatures/u)
  assert.doesNotMatch(source, /showExperimentalSubmenu/u)
  assert.doesNotMatch(source, /getSubmenuTriggerProps<HTMLButtonElement>\('experimental'/u)
  assert.doesNotMatch(source, /canUseExperimentalFeatures/u)
  assert.match(source, /case 'quick-prompts':/u)
  assert.match(source, /case 'plugins':/u)
  assert.match(source, /case 'skills':/u)
})

test('submenu sections render quick prompts, plugins, and skills only', () => {
  const source = readFileSync(ComposerAddMenuSubmenuSectionsPath, 'utf8')

  assert.match(source, /activeSubmenuId === 'quick-prompts'/u)
  assert.match(source, /activeSubmenuId === 'plugins'/u)
  assert.match(source, /activeSubmenuId === 'skills'/u)
  assert.doesNotMatch(source, /activeSubmenuId === 'experimental'/u)
  assert.doesNotMatch(source, /activeSubmenuId === 'tests'/u)
  assert.doesNotMatch(source, /data-plugin-id="orchestrator"/u)
  assert.doesNotMatch(source, /workspaceSandbox|workspace-sandbox/u)
})

test('legacy experimental copy still resolves in supported locales', () => {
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
