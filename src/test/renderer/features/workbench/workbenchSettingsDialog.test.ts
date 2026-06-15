/**
 * @test-meta
 * title: Workbench 设置弹窗
 * summary: 渲染层 · Workbench：验证设置弹窗的信息层级和扫描结构。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('workbench settings dialog exposes project context and per-section scan cues', () => {
  const dialog = readRendererFile(
    'features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')
  const zhMessages = readRendererFile('i18n/messages/zh-CN.ts')
  const enMessages = readRendererFile('i18n/messages/en-US.ts')

  assert.match(dialog, /workbenchSettingsProjectContext/u)
  assert.match(dialog, /workbenchSettingsProjectContextPath/u)
  assert.match(dialog, /workbenchSettingsNavDescription/u)
  assert.match(dialog, /workbenchSettingsContentDescription/u)
  assert.match(dialog, /description: t\('workbench\.settingsAppearanceDescription'\)/u)
  assert.match(dialog, /description: t\('workbench\.settingsAdvancedDescription'\)/u)

  assert.match(styles, /\.workbenchSettingsProjectContext\s*\{/u)
  assert.match(styles, /\.workbenchSettingsNavDescription\s*\{/u)
  assert.match(styles, /\.workbenchSettingsContentDescription\s*\{/u)

  assert.match(zhMessages, /settingsAppearanceDescription: /u)
  assert.match(zhMessages, /settingsAdvancedDescription: /u)
  assert.match(enMessages, /settingsAppearanceDescription: /u)
  assert.match(enMessages, /settingsAdvancedDescription: /u)
})
