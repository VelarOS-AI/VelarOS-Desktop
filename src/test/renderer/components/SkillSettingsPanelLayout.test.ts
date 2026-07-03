/**
 * @test-meta
 * title: Skills settings layout
 * summary: 渲染层 · 设置页 Skills：导入入口位于 tabs 工具栏右侧，而非标题工具组。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')
const SkillSettingsPanelPath = resolve(
  RendererRoot,
  'components/settings/sections/SkillSettingsPanel.tsx'
)
const SkillSettingsStylesPath = resolve(
  RendererRoot,
  'styles/components/settings/SkillSettingsPanel.module.css'
)
const ZhCnMessagesPath = resolve(RendererRoot, 'i18n/messages/zh-CN.ts')
const EnUsMessagesPath = resolve(RendererRoot, 'i18n/messages/en-US.ts')

function readSkillSettingsPanel(): string {
  return readFileSync(SkillSettingsPanelPath, 'utf8')
}

function readSkillSettingsStyles(): string {
  return readFileSync(SkillSettingsStylesPath, 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('import skill action is right aligned in the tabs toolbar', () => {
  const source = readSkillSettingsPanel()
  const styles = readSkillSettingsStyles()
  const zhCn = readFileSync(ZhCnMessagesPath, 'utf8')
  const enUs = readFileSync(EnUsMessagesPath, 'utf8')
  const titleAddonStart = source.indexOf('titleAddon=')
  const tabsStart = source.indexOf('<Tabs defaultValue="installed">')
  const toolbarStart = source.indexOf('<div className={styles.tabsToolbar}>')
  const firstTabsContentStart = source.indexOf('<TabsContent value="installed"')
  const titleAddonSource = source.slice(titleAddonStart, tabsStart)
  const toolbarSource = source.slice(toolbarStart, firstTabsContentStart)

  assert.match(source, /<div className=\{styles\.tabsToolbar\}>[\s\S]*?<TabsList/u)
  assert.match(
    toolbarSource,
    /<div className=\{styles\.tabsToolbar\}>[\s\S]*?<IconButton[\s\S]*?className=\{styles\.importAction\}[\s\S]*?label=\{t\('settings\.skillImportAction'\)\}[\s\S]*?onClick=\{model\.importFile\}[\s\S]*?<UploadSimpleIcon/u
  )
  assert.doesNotMatch(toolbarSource, /<Button/u)
  assert.doesNotMatch(toolbarSource, /<DownloadSimpleIcon/u)
  assert.doesNotMatch(titleAddonSource, /onClick=\{model\.importFile\}/u)

  const toolbarRule = readRule(styles, '.tabsToolbar')
  assert.match(toolbarRule, /display:\s*flex/u)
  assert.match(toolbarRule, /justify-content:\s*space-between/u)
  assert.match(toolbarRule, /align-items:\s*center/u)

  assert.match(zhCn, /skillImportAction:\s*'本地上传'/u)
  assert.match(enUs, /skillImportAction:\s*'Upload local'/u)
})
