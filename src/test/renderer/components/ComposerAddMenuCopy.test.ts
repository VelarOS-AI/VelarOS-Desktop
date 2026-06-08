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

import type { MessageKey } from '../../../renderer/src/i18n'
import { readMessage } from '../../../renderer/src/i18n/core/i18n.shared'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const WorkspaceSessionControlViewModelPath = resolve(
  TestDir,
  '../../../renderer/src/hooks/workspace/useWorkspaceSessionControlViewModel.ts'
)
const WorkspaceSessionFlyoutPath = resolve(
  TestDir,
  '../../../renderer/src/components/business/workspace/WorkspaceSessionFlyout.tsx'
)

function readComposerAddMenuPrimaryPanelSource(): string {
  return readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')
}

function readRendererSource(path: string): string {
  return readFileSync(path, 'utf8')
}

const HelpHintKeys = [
  'chat.composerGoalModeHint',
  'chat.composerPlanModeHint',
  'chat.composerPermissionsHint',
  'chat.composerPluginsHint',
  'chat.composerTestsHint',
] as const satisfies MessageKey[]

test('composer add menu wires help hints for the top-level capability rows', () => {
  const source = readComposerAddMenuPrimaryPanelSource()

  for (const key of HelpHintKeys) {
    assert.match(source, new RegExp(`help=\\{t\\('${key}'\\)\\}`, 'u'))
  }
})

test('composer add menu exposes goal mode as a top-level switch', () => {
  const source = readComposerAddMenuPrimaryPanelSource()

  assert.match(source, /case 'goal-mode':/u)
  assert.match(source, /label=\{t\('chat\.composerGoalMode'\)\}/u)
  assert.match(source, /updateGoalMode\(checked\)/u)
})

test('composer add menu help hints resolve in supported locales', () => {
  const locales: AppLocale[] = ['zh-CN', 'en-US']

  for (const locale of locales) {
    for (const key of HelpHintKeys) {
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

test('composer permission mode copy uses standard permission wording', () => {
  assert.equal(readMessage('zh-CN', 'chat.composerPermissions'), '权限')
  assert.equal(readMessage('en-US', 'chat.composerPermissions'), 'Permissions')
  assert.equal(readMessage('zh-CN', 'chat.composerPermissionLowRisk'), '标准')
  assert.equal(readMessage('en-US', 'chat.composerPermissionLowRisk'), 'Standard')
  assert.equal(readMessage('zh-CN', 'chat.composerPermissionFullAccess'), '完全访问')
  assert.equal(readMessage('en-US', 'chat.composerPermissionFullAccess'), 'Full Access')
  assert.equal(readMessage('zh-CN', 'tools.permissionLabel'), '底层能力')
  assert.equal(readMessage('en-US', 'tools.permissionLabel'), 'Raw capabilities')
  assert.equal(readMessage('zh-CN', 'chat.manualTestCapabilityTitle'), '标准权限')
  assert.equal(readMessage('en-US', 'chat.manualTestCapabilityTitle'), 'Standard permissions')
  assert.equal(readMessage('zh-CN', 'settings.tabPermissions'), '权限')
  assert.equal(readMessage('en-US', 'settings.tabPermissions'), 'Permissions')

  for (const key of [
    'chat.composerPermissions',
    'chat.composerPermissionsHint',
    'chat.composerPermissionLowRiskHint',
    'chat.composerPermissionFullAccessHint',
    'workspaceAutoApproval.description',
    'capabilityAutoApproval.description',
    'chat.manualTestCapabilityDescription',
    'settings.permissionSectionDescription',
  ] as const satisfies MessageKey[]) {
    assert.match(readMessage('zh-CN', key), /权限/u)
    assert.match(readMessage('en-US', key), /permission/i)
  }
})

test('workspace source copy names the hidden root as the system workspace', () => {
  assert.equal(readMessage('zh-CN', 'workspace.systemRoot'), '系统工作区')
  assert.equal(readMessage('en-US', 'workspace.systemRoot'), 'System workspace')
})

test('workspace session control presents the system workspace instead of an empty state by default', () => {
  const viewModelSource = readRendererSource(WorkspaceSessionControlViewModelPath)
  const flyoutSource = readRendererSource(WorkspaceSessionFlyoutPath)

  assert.match(viewModelSource, /t\('workspace\.systemRoot'\)/u)
  assert.match(flyoutSource, /systemRoot/u)
  assert.doesNotMatch(
    flyoutSource,
    /const shouldShowEmptyState = !hasProjectRoots && !hasBrowserSiteUrls/u
  )
})
