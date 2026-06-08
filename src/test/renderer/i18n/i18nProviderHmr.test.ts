/**
 * @test-meta
 * title: I18n provider HMR context
 * summary: Renderer i18n context survives hot reload so lazy providers keep using the same instance.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const I18nProviderPath = resolve(TestDir, '../../../renderer/src/i18n/core/I18nProvider.tsx')
const UseChatConfigPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/config/useChatConfig.ts'
)

test('I18n context is persisted across HMR reloads', () => {
  const source = readFileSync(I18nProviderPath, 'utf8')

  assert.match(source, /import\.meta\.hot\?\.data/u)
  assert.match(source, /i18nContext/u)
  assert.match(source, /import\.meta\.hot\.data\.i18nContext = I18nContext/u)
})

test('ChatConfig context is persisted across HMR reloads', () => {
  const source = readFileSync(UseChatConfigPath, 'utf8')

  assert.match(source, /import\.meta\.hot\?\.data/u)
  assert.match(source, /chatConfigContext/u)
  assert.match(source, /import\.meta\.hot\.data\.chatConfigContext = ChatConfigContext/u)
})
