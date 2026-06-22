/**
 * @test-meta
 * title: System safety controls
 * summary: 渲染层 · 安全防护：设置页默认保护模式、全局持久弹窗和决策按钮接入 IPC。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(TestDir, '../../../..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(RepoRoot, path), 'utf8')
}

test('system settings expose safety governor enabled switch and protective mode selector', () => {
  const types = readRepoFile('packages/core/src/types/system.ts')
  const defaults = readRepoFile('packages/core/src/constants/config.ts')
  const context = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const actions = readRepoFile('src/renderer/src/hooks/app/provider/useSystemConfigActions.ts')
  const provider = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')
  const settingsHook = readRepoFile('src/renderer/src/hooks/settings/useSystemSettings.ts')
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )

  assert.match(types, /SystemSafetyConfig/u)
  assert.match(defaults, /systemSafety:\s*\{[\s\S]*enabled:\s*true/u)
  assert.match(defaults, /systemSafety:\s*\{[\s\S]*mode:\s*'protective'/u)
  assert.match(context, /SystemConfigSafetyContextValue/u)
  assert.match(actions, /setSystemSafetyConfig/u)
  assert.match(provider, /runtimeConfig\.systemSafety/u)
  assert.match(settingsHook, /systemSafetyModeOptions/u)
  assert.match(settingsHook, /systemSafety:\s*\{/u)
  assert.match(systemSection, /settings\.systemSafety\.enabled/u)
  assert.match(systemSection, /settings\.systemSafety\.mode/u)
})

test('app mounts a non-auto-closing full-screen safety report overlay fed by push IPC events', () => {
  const hook = readRepoFile('src/renderer/src/hooks/system/useSystemSafetyAlerts.ts')
  const popup = readRepoFile('src/renderer/src/components/system/SystemSafetyGlobalPopup.tsx')
  const popupStyles = readRepoFile(
    'src/renderer/src/styles/components/system/SystemSafetyGlobalPopup.module.css'
  )
  const app = readRepoFile('src/renderer/src/App.tsx')
  const rendererIpc = readRepoFile('src/renderer/src/ipc/index.ts')
  const ipcContract = readRepoFile('packages/ipc/src/rendererIpcContract.ts')
  const channels = readRepoFile('packages/ipc/src/channels.ts')

  assert.match(channels, /System_SafetyAlert/u)
  assert.match(channels, /System_SendSafetyChatMessage/u)
  assert.match(ipcContract, /onSystemSafetyAlert/u)
  assert.match(ipcContract, /applySystemSafetyAction/u)
  assert.match(ipcContract, /sendSystemSafetyChatMessage/u)
  assert.match(rendererIpc, /System_SafetyAlert/u)
  assert.match(rendererIpc, /System_ApplySafetyAction/u)
  assert.match(rendererIpc, /System_SendSafetyChatMessage/u)
  assert.match(hook, /onSystemSafetyAlert/u)
  assert.match(hook, /applySystemSafetyAction/u)
  assert.match(hook, /sendSystemSafetyChatMessage/u)
  assert.doesNotMatch(hook, /setInterval|setTimeout/u)
  assert.match(popup, /autoClose\s*===\s*false/u)
  assert.match(popup, /data-system-safety-popup/u)
  assert.match(popup, /data-system-safety-overlay/u)
  assert.match(popup, /data-system-safety-report-card/u)
  assert.match(popup, /data-system-safety-chat-card/u)
  assert.match(popup, /data-system-safety-chat-transcript/u)
  assert.match(popup, /data-system-safety-chat-input/u)
  assert.match(popup, /data-system-safety-actions/u)
  assert.match(popup, /alert\.report/u)
  assert.doesNotMatch(popup, /applyAction\('custom-user-command'/u)
  assert.match(popupStyles, /position:\s*fixed/u)
  assert.match(popupStyles, /inset:\s*0/u)
  assert.match(popupStyles, /backdrop-filter/u)
  assert.match(app, /SystemSafetyGlobalPopup/u)
})
