import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function extractBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex)

  assert.notEqual(startIndex, -1, `${start} not found`)
  assert.notEqual(endIndex, -1, `${end} not found after ${start}`)

  return source.slice(startIndex, endIndex)
}

test('workbench settings omits the project context card and section header chrome', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')

  assert.doesNotMatch(source, /styles\.workbenchSettingsProjectContext/u)
  assert.doesNotMatch(source, /styles\.workbenchSettingsContentHeader/u)
  assert.doesNotMatch(css, /\.workbenchSettingsProjectContext\b/u)
  assert.doesNotMatch(css, /\.workbenchSettingsContentHeader\b/u)
})

test('workbench settings AI rules stay as compact file rows without preview status chrome', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')

  assert.doesNotMatch(source, /workbenchSettingsAiRulePreview/u)
  assert.doesNotMatch(source, /settingsAiRulesTruncated/u)
  assert.doesNotMatch(source, /truncatedFiles/u)
  assert.doesNotMatch(source, /omittedFiles/u)
  assert.doesNotMatch(css, /\.workbenchSettingsAiRulePreview\b/u)
})

test('workbench settings AI rules omit top chrome and expand content inline from rows', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')
  const aiRulesRow = extractBetween(
    source,
    'function renderProjectAiRuleRow(file: WorkbenchProjectAiRuleFile): ReactElement',
    'function renderAppearanceSection(): ReactElement'
  )
  const aiRulesSection = extractBetween(
    source,
    'function renderAiRulesSection(): ReactElement',
    'function renderKeymapSection(): ReactElement'
  )

  assert.doesNotMatch(aiRulesSection, /workbenchSettingsAiRulesToolbar/u)
  assert.doesNotMatch(aiRulesSection, /settingsAiRulesRefresh/u)
  assert.doesNotMatch(aiRulesSection, /settingsAiRulesCreate/u)
  assert.doesNotMatch(aiRulesSection, /workbenchSettingsWarning/u)
  assert.doesNotMatch(aiRulesRow, /settingsAiRulesOpen/u)
  assert.doesNotMatch(aiRulesRow, /onOpenProjectFile/u)
  assert.match(source, /expandedProjectAiRulePath/u)
  assert.match(source, /setExpandedProjectAiRulePath/u)
  assert.match(aiRulesRow, /file\.content/u)
  assert.match(css, /\.workbenchSettingsAiRuleContent\b/u)
})

test('workbench settings AI rule content shares the same item shell as its file header', () => {
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')
  const itemRule = extractBetween(
    css,
    '.workbenchSettingsAiRuleItem {',
    '.workbenchSettingsAiRuleRow {'
  )
  const contentRule = extractBetween(
    css,
    '.workbenchSettingsAiRuleContent {',
    '.workbenchSettingsAiRulesEmpty {'
  )

  assert.match(itemRule, /border: 1px solid var\(--workbench-border-soft\)/u)
  assert.match(itemRule, /border-radius: var\(--workbench-radius-lg\)/u)
  assert.match(itemRule, /overflow: hidden/u)
  assert.match(contentRule, /margin: 0/u)
  assert.doesNotMatch(contentRule, /margin:\s*0 0 10px 40px/u)
  assert.doesNotMatch(contentRule, /border-radius/u)
})

test('workbench settings keeps reset actions on their owning sections', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const appearanceSection = extractBetween(
    source,
    'function renderAppearanceSection(): ReactElement',
    'function renderEditorSection(): ReactElement'
  )
  const keymapSection = extractBetween(
    source,
    'function renderKeymapSection(): ReactElement',
    'function renderLanguageSection(): ReactElement'
  )
  const advancedSection = extractBetween(
    source,
    'function renderAdvancedSection(): ReactElement',
    'function renderActiveSection(): ReactElement'
  )

  assert.match(appearanceSection, /settingsResetAppearance/u)
  assert.match(keymapSection, /settingsResetKeymap/u)
  assert.doesNotMatch(advancedSection, /settingsResetAppearance/u)
  assert.doesNotMatch(advancedSection, /settingsResetKeymap/u)
})

test('workbench settings top chrome keeps only one compact title clear of macOS traffic lights', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')
  const headerMarkup = extractBetween(
    source,
    '<header className={styles.workbenchSettingsHeader}>',
    '<IconButton'
  )
  const dialogRule = extractBetween(
    css,
    '.workbenchSettingsDialog {',
    '.workbenchSettingsDialog:focus'
  )
  const headerRule = extractBetween(
    css,
    '.workbenchSettingsHeader {',
    '.workbenchSettingsTitleGroup'
  )
  const sidebarRule = extractBetween(
    css,
    '.workbenchSettingsSidebar {',
    '.workbenchSettingsNavItem {'
  )
  const sectionPanelRule = extractBetween(
    css,
    '.workbenchSettingsSectionPanel {',
    '.workbenchSettingsSectionPanel > *'
  )

  assert.match(headerMarkup, /workbenchSettingsTitle/u)
  assert.doesNotMatch(headerMarkup, /workbenchSettingsSubtitle/u)
  assert.doesNotMatch(headerMarkup, /activeSectionMeta/u)
  assert.doesNotMatch(source, /const activeSectionMeta/u)
  assert.match(dialogRule, /grid-template-rows: 40px minmax\(0, 1fr\)/u)
  assert.match(headerRule, /padding-inline: 76px 10px/u)
  assert.match(headerRule, /-webkit-app-region: drag/u)
  assert.match(css, /\.workbenchSettingsCloseButton\s*\{[\s\S]*-webkit-app-region: no-drag/u)
  assert.match(sidebarRule, /gap: 2px/u)
  assert.match(sidebarRule, /padding: 10px 8px/u)
  assert.match(sectionPanelRule, /padding: 14px clamp\(18px, 4vw, 40px\) 36px/u)
})

test('workbench settings omits the code graph section', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const presentation = readRepoFile(
    'src/renderer/src/features/workbench/StandaloneWorkbenchPagePresentation.tsx'
  )
  const sectionsBlock = extractBetween(source, 'const sections = useMemo(', 'const refreshProjectAiRules')
  const activeSectionSwitch = extractBetween(
    source,
    'function renderActiveSection(): ReactElement',
    'return ('
  )
  const settingsDialogCall = extractBetween(
    presentation,
    '<WorkbenchSettingsDialog',
    'onOpenChange={setSettingsOpen}'
  )

  assert.doesNotMatch(sectionsBlock, /code-graph/u)
  assert.doesNotMatch(sectionsBlock, /settingsCodeGraph/u)
  assert.doesNotMatch(activeSectionSwitch, /renderCodeGraphSection/u)
  assert.doesNotMatch(source, /function renderCodeGraphSection/u)
  assert.doesNotMatch(settingsDialogCall, /CodeGraph/u)
})

test('workbench settings reset appearance action is icon only', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const appearanceSection = extractBetween(
    source,
    'function renderAppearanceSection(): ReactElement',
    'function renderEditorSection(): ReactElement'
  )
  const resetAppearanceRow = extractBetween(
    appearanceSection,
    "title={t('workbench.settingsResetAppearance')}",
    '</SettingRow>'
  )

  assert.match(resetAppearanceRow, /<IconButton/u)
  assert.doesNotMatch(resetAppearanceRow, /<Button/u)
  assert.doesNotMatch(resetAppearanceRow, /settingsReset'\)/u)
})

test('workbench settings reset keymap action is icon only', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const keymapSection = extractBetween(
    source,
    'function renderKeymapSection(): ReactElement',
    'function renderLanguageSection(): ReactElement'
  )
  const resetKeymapRow = extractBetween(
    keymapSection,
    "title={t('workbench.settingsResetKeymap')}",
    '</SettingRow>'
  )

  assert.match(resetKeymapRow, /<IconButton/u)
  assert.doesNotMatch(resetKeymapRow, /<Button/u)
  assert.doesNotMatch(resetKeymapRow, /settingsReset'\)/u)
})

test('workbench settings plugins keep the local list with a single icon action', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const pluginsSection = extractBetween(
    source,
    'function renderPluginsSection(): ReactElement',
    'function renderAdvancedSection(): ReactElement'
  )
  const searchRule = extractBetween(
    css,
    '.workbenchSettingsPluginSearch {',
    '.workbenchSettingsPluginRow {'
  )

  assert.doesNotMatch(source, /RemotePluginPreview/u)
  assert.doesNotMatch(pluginsSection, /settingsRemotePlugins/u)
  assert.doesNotMatch(pluginsSection, /workbenchSettingsRemotePlugins/u)
  assert.doesNotMatch(css, /\.workbenchSettingsRemotePlugins\b/u)
  assert.doesNotMatch(css, /\.workbenchSettingsSubHeader\b/u)
  assert.doesNotMatch(enMessages, /planned plugin sources/u)
  assert.doesNotMatch(zhMessages, /规划中的插件来源/u)

  assert.match(pluginsSection, /<IconButton/u)
  assert.doesNotMatch(pluginsSection, /<Button/u)
  assert.doesNotMatch(pluginsSection, /WorkbenchSettingsPill/u)
  assert.doesNotMatch(
    pluginsSection,
    />\s*\{t\('workbench\.settingsPlugin(?:Installed|Install)'\)\}\s*</u
  )
  assert.doesNotMatch(pluginsSection, /settingsPluginInstall'\)[\s\S]*<\/Button>/u)

  assert.match(searchRule, /input:global\(\.velar-input\)/u)
  assert.match(searchRule, /background: transparent/u)
  assert.match(searchRule, /box-shadow: none/u)
  assert.doesNotMatch(searchRule, /\.workbenchSettingsPluginSearch input\s*\{/u)
})

test('workbench settings theme cards use warm cool light dark presets without selected borders', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')
  const appearanceSection = extractBetween(
    source,
    'function renderAppearanceSection(): ReactElement',
    'function renderEditorSection(): ReactElement'
  )
  const selectedThemeRule = extractBetween(
    css,
    ".workbenchSettingsThemeButton[data-active='true']",
    '.workbenchSettingsThemeSwatch'
  )

  assert.match(appearanceSection, /settingsThemeWarm/u)
  assert.match(appearanceSection, /settingsThemeCool/u)
  assert.match(appearanceSection, /settingsThemeLight/u)
  assert.match(appearanceSection, /settingsThemeDark/u)
  assert.doesNotMatch(appearanceSection, /settingsThemeClassic/u)
  assert.doesNotMatch(appearanceSection, /settingsThemeGraphite/u)
  assert.doesNotMatch(appearanceSection, /settingsThemeDarcula/u)
  assert.doesNotMatch(selectedThemeRule, /border-color/u)
  assert.match(selectedThemeRule, /box-shadow/u)
})

test('workbench settings exposes theme color choices with an expanded palette', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/components/settings/WorkbenchSettingsDialog.tsx'
  )
  const preferences = readRepoFile(
    'src/renderer/src/features/workbench/models/settings/workbenchPreferences.ts'
  )
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const appearanceSection = extractBetween(
    source,
    'function renderAppearanceSection(): ReactElement',
    'function renderEditorSection(): ReactElement'
  )

  assert.match(enMessages, /settingsAccent: 'Theme color'/u)
  assert.match(zhMessages, /settingsAccent: '主题色'/u)

  for (const value of ['blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet', 'slate']) {
    assert.match(preferences, new RegExp(`'${value}'`, 'u'))
    assert.match(appearanceSection, new RegExp(`value: '${value}'`, 'u'))
  }

  for (const key of ['Blue', 'Teal', 'Green', 'Amber', 'Orange', 'Rose', 'Violet', 'Slate']) {
    assert.match(appearanceSection, new RegExp(`settingsAccent${key}`, 'u'))
    assert.match(enMessages, new RegExp(`settingsAccent${key}`, 'u'))
    assert.match(zhMessages, new RegExp(`settingsAccent${key}`, 'u'))
  }
})
