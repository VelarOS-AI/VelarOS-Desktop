/**
 * @test-meta
 * title: 聊天添加菜单文案
 * summary: 渲染层 · 聊天输入框：验证添加菜单说明入口和运行模式中文标签。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { AppLocale } from '@velaros/core/types'

import { resolveWorkspaceSourceTagLabel } from '../../../renderer/src/components/business/workspace/workspaceSessionControl.shared'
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
const ChatInputStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/composer/ChatInput.module.css'
)
const WorkspaceSessionControlViewModelPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/workspace/useWorkspaceSessionControlViewModel.ts'
)
const WorkspaceSessionFlyoutPath = resolve(
  TestDir,
  '../../../renderer/src/components/business/workspace/WorkspaceSessionFlyout.tsx'
)
const EmptyStatePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/panes/EmptyState.tsx'
)

function readComposerAddMenuPrimaryPanelSource(): string {
  return readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')
}

function readRendererSource(path: string): string {
  return readFileSync(path, 'utf8')
}

function readCssRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

const ComposerAddMenuHiddenCapabilityHints = [
  'chat.composerGoalModeHint',
  'chat.composerPlanModeHint',
  'chat.composerPluginsHint',
  'chat.composerTestsHint',
] as const satisfies MessageKey[]

test('composer add menu primary panel includes plan, goal, plugins, and skills', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )
  const source = readComposerAddMenuPrimaryPanelSource()

  assert.deepEqual(COMPOSER_PRIMARY_PANEL_SLOT_ORDER, [
    'quick-prompts',
    'attachments',
    'plan',
    'html-artifact',
    'goal',
    'plugins',
    'skills',
  ])
  assert.match(source, /case 'quick-prompts':/u)
  assert.match(source, /case 'attachments':/u)
  assert.match(source, /case 'plan':/u)
  assert.match(source, /case 'html-artifact':/u)
  assert.match(source, /case 'goal':/u)
  assert.match(source, /case 'plugins':/u)
  assert.match(source, /case 'skills':/u)
  assert.doesNotMatch(source, /case 'experimental':/u)
  assert.doesNotMatch(source, /case 'tests':/u)
})

test('composer plan and goal rows expose right-side switches', () => {
  const source = readComposerAddMenuPrimaryPanelSource()

  assert.match(source, /import \{ Switch \} from '@velaros\/ui\/primitives\/forms\/Switch'/u)
  assert.match(source, /checked=\{planModeActive\}/u)
  assert.match(source, /checked=\{goalModeActive\}/u)
  assert.match(source, /className=\{styles\.composerMenuSwitch\}/u)
  assert.match(source, /onCheckedChange=\{updatePlanMode\}/u)
  assert.match(source, /onCheckedChange=\{updateGoalMode\}/u)
})

test('composer plan and goal rows expose help slots', () => {
  const source = readComposerAddMenuPrimaryPanelSource()

  assert.match(source, /import \{ ComposerMenuItemBody \} from '\.\/ComposerMenuItemChrome'/u)
  assert.match(
    source,
    /<ComposerMenuItemBody[\s\S]*?label=\{t\('chat\.composerPlanMode'\)\}[\s\S]*?help=\{t\('chat\.composerPlanModeHint'\)\}/u
  )
  assert.match(
    source,
    /<ComposerMenuItemBody[\s\S]*?label=\{t\('chat\.composerGoalMode'\)\}[\s\S]*?help=\{t\('chat\.composerGoalModeHint'\)\}/u
  )
})

test('composer plugin submenu keeps the legacy three-column plugin layout', () => {
  const source = readRendererSource(ComposerAddMenuSubmenuSectionsPath)
  const styles = readRendererSource(ChatInputStylesPath)
  const pluginMenuBlocks = [...styles.matchAll(/\.composerPluginMenu\s*\{(?<body>[\s\S]*?)\n\}/gu)]
    .map((match) => match.groups?.body ?? '')
    .filter(Boolean)

  assert.match(source, /data-plugin-layout="three-column"/u)
  assert.match(source, /styles\.composerPluginMenu/u)
  assert.match(source, /menu\.classes\.allowOverflowPanel/u)
  assert.match(source, /activePluginDetailId === 'office'/u)
  assert.match(source, /onPointerMove=\{handlePluginPanelPointerMove\}/u)
  assert.match(source, /if \(!pluginItem && activePluginDetailId === 'office'\) return/u)
  assert.doesNotMatch(source, /onPointerLeave=\{\(\) => setActivePluginDetailId\(null\)\}/u)
  assert.match(source, /<BusinessCascadingSubmenuSection[\s\S]*placementLevel=\{2\}/u)
  assert.match(source, /className=\{cn\(styles\.composerOfficeDetailMenu, menu\.classes\.nestedSubmenuPanel\)\}/u)
  assert.match(source, /hideHeader/u)
  assert.match(source, /submenuWidth="var\(--chat-input-menu-office-detail-width\)"/u)
  assert.match(source, /onPointerEnter=\{\(\) => setActivePluginDetailId\('office'\)\}/u)
  assert.match(source, /data-plugin-detail-menu="true"/u)
  assert.doesNotMatch(source, /<div\s+className=\{styles\.composerOfficeDetailMenu\}/u)
  assert.match(source, /styles\.composerPluginItem/u)
  assert.match(source, /<BusinessCascadingMenuItem[\s\S]*className=\{styles\.composerOfficeDetailItem\}/u)
  assert.match(source, /styles\.composerOfficeDetailMenu/u)
  assert.match(source, /styles\.composerOfficeDetailItem/u)
  assert.doesNotMatch(source, /\{officeDetailOptions\.length \? \(/u)
  assert.ok(pluginMenuBlocks.length > 0)
  assert.match(styles, /\.composerPluginMenu[\s\S]*width: var\(--chat-input-menu-plugin-width\)/u)
  for (const pluginMenuBlock of pluginMenuBlocks) {
    assert.doesNotMatch(pluginMenuBlock, /position:\s*absolute/u)
    assert.doesNotMatch(pluginMenuBlock, /left:\s*calc\(100%/u)
    assert.doesNotMatch(pluginMenuBlock, /bottom:\s*0/u)
    assert.doesNotMatch(pluginMenuBlock, /box-shadow:/u)
  }
  const officeDetailMenuRule = readCssRule(styles, '.composerOfficeDetailMenu')
  assert.doesNotMatch(officeDetailMenuRule, /position:\s*absolute/u)
  assert.doesNotMatch(officeDetailMenuRule, /left:\s*calc\(100%/u)
  assert.doesNotMatch(officeDetailMenuRule, /bottom:\s*0/u)
  const officeDetailBridgeRule = readCssRule(styles, '.composerOfficeDetailMenu::before')
  assert.match(officeDetailBridgeRule, /left:\s*calc\(-1 \* var\(--cascading-menu-flyout-gap\)\)/u)
  assert.match(officeDetailBridgeRule, /width:\s*var\(--cascading-menu-flyout-gap\)/u)
})

test('removed composer add menu capability hints still resolve in supported locales', () => {
  const locales: AppLocale[] = ['zh-CN', 'en-US']

  for (const locale of locales) {
    for (const key of ComposerAddMenuHiddenCapabilityHints) {
      const message = readMessage(locale, key)

      assert.notEqual(message, key)
      assert.notEqual(message.trim(), '')
    }
  }
})

test('zh-CN run profile labels use short menu copy', () => {
  assert.equal(readMessage('zh-CN', 'chat.composerRunProfile_auto'), '自动')
  assert.equal(readMessage('zh-CN', 'chat.composerRunProfile_expanded'), '实验')
})

test('non-composer permission copy still uses standard permission wording', () => {
  assert.equal(readMessage('zh-CN', 'tools.permissionLabel'), '底层能力')
  assert.equal(readMessage('en-US', 'tools.permissionLabel'), 'Raw capabilities')
  assert.equal(readMessage('zh-CN', 'chat.manualTestCapabilityTitle'), '标准权限')
  assert.equal(readMessage('en-US', 'chat.manualTestCapabilityTitle'), 'Standard permissions')
  assert.equal(readMessage('zh-CN', 'settings.tabPermissions'), '权限')
  assert.equal(readMessage('en-US', 'settings.tabPermissions'), 'Permissions')

  for (const key of [
    'workspaceAutoApproval.description',
    'capabilityAutoApproval.description',
    'chat.manualTestCapabilityDescription',
    'settings.permissionSectionDescription',
  ] as const satisfies MessageKey[]) {
    assert.match(readMessage('zh-CN', key), /权限/u)
    assert.match(readMessage('en-US', key), /permission/i)
  }
})

test('workspace copy states each space positioning (daily / project coding / browser automation)', () => {
  assert.equal(readMessage('zh-CN', 'workspace.systemRoot'), '日常任务')
  assert.equal(readMessage('en-US', 'workspace.systemRoot'), 'Daily tasks')
  assert.equal(readMessage('zh-CN', 'workspace.projectRoot'), '项目开发')
  assert.equal(readMessage('en-US', 'workspace.projectRoot'), 'Project coding')
  assert.equal(readMessage('zh-CN', 'workspace.browserSite'), '浏览器自动化')
  assert.equal(readMessage('en-US', 'workspace.browserSite'), 'Browser automation')
  // 定位说明（hint）用于悬浮提示，须与分类名一一配套存在。
  assert.match(readMessage('zh-CN', 'workspace.systemRootHint'), /日常/u)
  assert.match(readMessage('zh-CN', 'workspace.projectRootHint'), /代码|项目/u)
  assert.match(readMessage('zh-CN', 'workspace.browserSiteHint'), /浏览器|网页/u)
})

test('workspace source tags are hidden when they duplicate the visible workspace label', () => {
  assert.equal(resolveWorkspaceSourceTagLabel('系统工作区', '系统工作区'), null)
  assert.equal(resolveWorkspaceSourceTagLabel('浏览器工作区', '浏览器工作区'), null)
  assert.equal(resolveWorkspaceSourceTagLabel('VelarOS-Desktop', '项目工作区'), '项目工作区')
  assert.equal(resolveWorkspaceSourceTagLabel('example.com', '浏览器工作区'), '浏览器工作区')
})

test('workspace session flyout uses the duplicate label guard for source tags', () => {
  const flyoutSource = readRendererSource(WorkspaceSessionFlyoutPath)

  assert.match(flyoutSource, /resolveWorkspaceSourceTagLabel/u)
  assert.match(flyoutSource, /function renderSourceTag/u)
  assert.match(flyoutSource, /renderSourceTag\(\{\s*label: triggerDisplayLabel/u)
  assert.match(flyoutSource, /renderSourceTag\(\{[\s\S]*?label: t\('workspace\.systemRoot'\)/u)
  assert.match(flyoutSource, /renderSourceTag\(\{[\s\S]*?label: t\('workspace\.browserSite'\)/u)
})

test('workspace session control presents the system workspace instead of an empty state by default', () => {
  const viewModelSource = readRendererSource(WorkspaceSessionControlViewModelPath)
  const flyoutSource = readRendererSource(WorkspaceSessionFlyoutPath)
  const emptyStateSource = readRendererSource(EmptyStatePath)

  assert.match(viewModelSource, /t\('workspace\.systemRoot'\)/u)
  assert.match(flyoutSource, /systemRoot/u)
  assert.match(emptyStateSource, /mode=\{workspaceControl\?\.mode \?\? 'default'\}/u)
  assert.doesNotMatch(
    flyoutSource,
    /const shouldShowEmptyState = !hasProjectRoots && !hasBrowserSiteUrls/u
  )
})
