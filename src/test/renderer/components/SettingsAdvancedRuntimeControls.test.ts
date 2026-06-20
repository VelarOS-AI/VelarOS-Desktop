/**
 * @test-meta
 * title: Settings advanced runtime controls
 * summary: 渲染层 · 设置页：验证低频运行时设置保留全局入口，项目编排模式不再作为全局入口。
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

test('system config stores global runtime defaults for advanced settings', () => {
  const types = readRepoFile('packages/core/src/types/system.ts')
  const defaults = readRepoFile('packages/core/src/constants/config.ts')
  const schema = readRepoFile('src/main/config/Schema.ts')
  const normalizer = readRepoFile('src/main/config/Normalizer.ts')

  for (const field of [
    'runProfileOverride',
    'autoMemoryEnabled',
    'workspaceSandboxEnabled',
    'contextAttentionRouterEnabled',
    'contextAttentionRouterMode',
    'permissionConfirmationMode',
  ]) {
    assert.match(types, new RegExp(`${field}:`, 'u'))
    assert.match(defaults, new RegExp(`${field}:`, 'u'))
    assert.match(schema, new RegExp(`${field}:`, 'u'))
    assert.match(normalizer, new RegExp(`\\b${field}\\b`, 'u'))
  }
})

test('settings provider exposes advanced runtime config setters', () => {
  const context = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const actions = readRepoFile('src/renderer/src/hooks/app/provider/useSystemConfigActions.ts')
  const provider = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')

  assert.match(context, /advancedRuntime:/u)
  assert.match(actions, /setAdvancedRuntimeConfig/u)
  assert.match(provider, /runtimeConfig\.advancedRuntime/u)
  assert.match(provider, /systemConfigActions\.setAdvancedRuntimeConfig/u)
})

test('settings pages render runtime memory, sandbox, and open permission controls', () => {
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const permissionSection = readRepoFile(
    'src/renderer/src/components/settings/sections/PermissionsSettingsSection.tsx'
  )
  const settingsHook = readRepoFile('src/renderer/src/hooks/settings/useSystemSettings.ts')
  const permissionHook = readRepoFile('src/renderer/src/hooks/settings/usePermissionSettings.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.doesNotMatch(systemSection, /runProfileOverride/u)
  assert.doesNotMatch(systemSection, /advancedRuntime\.description/u)
  assert.match(systemSection, /SettingsSection title=\{settings\.advancedRuntime\.title\}/u)
  assert.doesNotMatch(systemSection, /orchestratorMode/u)
  assert.match(systemSection, /autoMemoryEnabled/u)
  assert.match(systemSection, /workspaceSandboxEnabled/u)
  assert.match(systemSection, /contextAttentionRouterMode/u)
  assert.doesNotMatch(settingsHook, /orchestratorMode/u)
  assert.doesNotMatch(settingsHook, /runProfileOverrideOptions/u)
  assert.match(settingsHook, /contextAttentionRouterModeOptions/u)
  assert.match(permissionSection, /Select/u)
  assert.doesNotMatch(permissionSection, /SegmentedControl/u)
  assert.match(permissionHook, /permissionConfirmationModeOptions/u)
  assert.match(permissionHook, /advancedRuntime\.permissionConfirmationMode/u)
  assert.match(permissionHook, /setAdvancedRuntimeConfig\(\{ permissionConfirmationMode \}\)/u)
  assert.match(zhMessages, /permissionConfirmationModeStandardOpenLabel: '标准开放'/u)
  assert.match(zhMessages, /permissionConfirmationModeNeverAskLabel: '完全放开'/u)
  assert.match(zhMessages, /permissionConfirmationModeAskEveryTimeLabel: '手动确认'/u)
  assert.match(zhMessages, /contextAttentionRouterModeShadowLabel: '仅记录'/u)
  assert.match(zhMessages, /contextAttentionRouterModeGuardedLabel: '受控接管'/u)
  assert.match(zhMessages, /contextAttentionRouterModeActiveLabel: '主动优化'/u)
  assert.match(enMessages, /permissionConfirmationModeStandardOpenLabel: 'Standard open'/u)
  assert.match(enMessages, /permissionConfirmationModeNeverAskLabel: 'Never ask'/u)
  assert.match(enMessages, /permissionConfirmationModeAskEveryTimeLabel: 'Manual confirm'/u)
  assert.match(enMessages, /contextAttentionRouterModeShadowLabel: 'Trace only'/u)
  assert.match(enMessages, /contextAttentionRouterModeGuardedLabel: 'Guarded routing'/u)
  assert.match(enMessages, /contextAttentionRouterModeActiveLabel: 'Active optimization'/u)
})

test('settings page folds editor roots and prompt appendix into the primary system card', () => {
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const beforeAdvancedRuntime =
    systemSection.split('<SettingsSection title={settings.advancedRuntime.title}')[0] ?? ''
  const afterGitSection =
    systemSection.split('<SettingsSection title={gitSettings.title}>')[1] ?? ''

  assert.match(beforeAdvancedRuntime, /<DefaultEditorSelectRow/u)
  assert.match(beforeAdvancedRuntime, /<ProjectDiscoveryRootsPanel/u)
  assert.match(beforeAdvancedRuntime, /<SystemPromptAppendField/u)
  assert.doesNotMatch(
    afterGitSection,
    /<DefaultEditorSelectRow|<ProjectDiscoveryRootsPanel|<SystemPromptAppendField/u
  )
})

test('settings page exposes browser search engine select with google and bing icons', () => {
  const types = readRepoFile('packages/core/src/types/system.ts')
  const defaults = readRepoFile('packages/core/src/constants/config.ts')
  const schema = readRepoFile('src/main/config/Schema.ts')
  const normalizer = readRepoFile('src/main/config/Normalizer.ts')
  const context = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const actions = readRepoFile('src/renderer/src/hooks/app/provider/useSystemConfigActions.ts')
  const provider = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const settingsHook = readRepoFile('src/renderer/src/hooks/settings/useSystemSettings.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.match(types, /BrowserSearchEngineId/u)
  assert.match(types, /BrowserAutomationMode/u)
  assert.match(types, /browser:\s*SystemBrowserConfig/u)
  assert.match(defaults, /browser:\s*\{[\s\S]*searchEngine:\s*'google'/u)
  assert.match(defaults, /browser:\s*\{[\s\S]*automationMode:\s*'webview'/u)
  assert.match(schema, /PersistedBrowserConfigSchema/u)
  assert.match(schema, /searchEngine:\s*z\.enum\(\['google', 'bing'\]/u)
  assert.match(schema, /automationMode:\s*z\.enum\(\['webview', 'external'\]/u)
  assert.match(schema, /browser:\s*PersistedBrowserConfigSchema\.optional\(\)/u)
  assert.match(normalizer, /normalizeBrowserConfig/u)
  assert.match(normalizer, /automationMode === 'webview' \|\| automationMode === 'external'/u)
  assert.match(context, /SystemConfigBrowserContextValue/u)
  assert.match(actions, /setBrowserConfig/u)
  assert.match(provider, /runtimeConfig\.browser/u)
  assert.match(systemSection, /settings\.browserSearchEngine/u)
  assert.match(systemSection, /settings\.browserAutomationMode/u)
  assert.match(settingsHook, /browserSearchEngineOptions/u)
  assert.match(settingsHook, /browserAutomationModeOptions/u)
  assert.match(settingsHook, /GoogleLogoIcon/u)
  assert.match(settingsHook, /BingLogoIcon/u)
  assert.doesNotMatch(settingsHook, /fill:\s*'#008373'|fill:\s*'#00a4ef'/u)
  assert.match(settingsHook, /function BingLogoIcon\(\): ReactElement \{[\s\S]*useId\(\)/u)
  assert.match(settingsHook, /radialGradient/u)
  assert.match(settingsHook, /linearGradient/u)
  assert.match(settingsHook, /#00bbec/u)
  assert.match(settingsHook, /#2756a9/u)
  assert.match(settingsHook, /#00cacc/u)
  assert.match(zhMessages, /browserSearchEngineGoogleLabel: 'Google'/u)
  assert.match(zhMessages, /browserSearchEngineBingLabel: 'Bing'/u)
  assert.match(zhMessages, /browserAutomationModeExternalLabel: '外部浏览器'/u)
  assert.match(enMessages, /browserSearchEngineGoogleLabel: 'Google'/u)
  assert.match(enMessages, /browserSearchEngineBingLabel: 'Bing'/u)
  assert.match(enMessages, /browserAutomationModeExternalLabel: 'External browser'/u)
})

test('browser workspace stage can launch external browser mode without mounting webview', () => {
  const surfaceHook = readRepoFile(
    'src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts'
  )
  const surfaceTypes = readRepoFile(
    'src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts'
  )
  const stageHook = readRepoFile('src/renderer/src/hooks/chat/browser/useBrowserPageStage.ts')
  const attachmentHook = readRepoFile(
    'src/renderer/src/hooks/chat/browser/useBrowserPageStageAttachment.ts'
  )
  const stageComponent = readRepoFile(
    'src/renderer/src/components/chat/browser/workspace/BrowserWorkspaceStage.tsx'
  )
  const stageSurface = readRepoFile(
    'src/renderer/src/features/chat/surfaces/ChatBrowserStageSurface.tsx'
  )

  assert.match(surfaceTypes, /browserAutomationMode:\s*BrowserAutomationMode/u)
  assert.match(surfaceHook, /browserConfig\.automationMode/u)
  assert.match(stageHook, /browserAutomationMode:\s*BrowserAutomationMode/u)
  assert.match(stageHook, /isExternalBrowserAutomation/u)
  assert.match(attachmentHook, /launchExternalBrowserPage/u)
  assert.match(attachmentHook, /browserAutomationMode === 'external'/u)
  assert.match(stageComponent, /renderWebview/u)
  assert.match(
    stageSurface,
    /renderWebview=\{browserSurface\.browserAutomationMode === 'webview'\}/u
  )
})

test('settings page exposes system primary color without touching editor color settings', () => {
  const packageJson = readRepoFile('package.json')
  const types = readRepoFile('packages/core/src/types/system.ts')
  const defaults = readRepoFile('packages/core/src/constants/config.ts')
  const context = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const provider = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')
  const componentLibraryProvider = readRepoFile(
    'src/renderer/src/features/componentLibrary/providers/ComponentLibraryPreferencesProvider.tsx'
  )
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const primaryColorPicker = readRepoFile(
    'src/renderer/src/components/settings/sections/PrimaryColorPicker.tsx'
  )
  const primaryColorPickerStyles = readRepoFile(
    'src/renderer/src/styles/components/settings/SystemPrimaryColorPicker.module.css'
  )
  const settingsHook = readRepoFile('src/renderer/src/hooks/settings/useSystemSettings.ts')
  const workbenchStyles = readRepoFile(
    'src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
  )
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.match(types, /primaryColor:\s*string/u)
  assert.match(packageJson, /"react-colorful":/u)
  assert.match(defaults, /primaryColor:\s*'#111111'/u)
  assert.match(context, /primaryColor:\s*string/u)
  assert.match(context, /setPrimaryColor:\s*\(color:\s*string\) => Promise<void>/u)
  assert.match(provider, /usePrimaryColorTheme\(rendererPreferences\.primaryColor\)/u)
  assert.match(provider, /setPrimaryColor/u)
  assert.match(
    componentLibraryProvider,
    /usePrimaryColorTheme\(rendererPreferences\.primaryColor\)/u
  )
  assert.match(systemSection, /settings\.primaryColor/u)
  assert.match(systemSection, /PrimaryColorPicker/u)
  assert.doesNotMatch(systemSection, /type="color"/u)
  assert.match(primaryColorPicker, /HexColorPicker/u)
  assert.match(primaryColorPicker, /HexColorInput/u)
  assert.match(primaryColorPickerStyles, /\.trigger\s*\{[\s\S]*width:\s*156px;/u)
  assert.match(primaryColorPickerStyles, /\.trigger\s*\{[\s\S]*max-width:\s*100%;/u)
  assert.match(primaryColorPickerStyles, /\.panel\s+:global\(\.react-colorful\)/u)
  assert.match(settingsHook, /primaryColor:/u)
  assert.match(settingsHook, /setPrimaryColor/u)
  assert.match(zhMessages, /primaryColorLabel: '主色'/u)
  assert.match(zhMessages, /primaryColorHint: '用于系统界面强调色/u)
  assert.match(enMessages, /primaryColorLabel: 'Primary color'/u)
  assert.match(enMessages, /primaryColorHint: 'Used for system UI accents/u)
  assert.match(workbenchStyles, /--workbench-editor-caret:\s*#111111;/u)
})

test('settings page groups git config and exposes access token plus ssh private key path', () => {
  const types = readRepoFile('packages/core/src/types/system.ts')
  const defaults = readRepoFile('packages/core/src/constants/config.ts')
  const schema = readRepoFile('src/main/config/Schema.ts')
  const normalizer = readRepoFile('src/main/config/Normalizer.ts')
  const systemSection = readRepoFile(
    'src/renderer/src/components/settings/sections/SystemSettingsSection.tsx'
  )
  const settingsHook = readRepoFile('src/renderer/src/hooks/settings/useSystemSettings.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.match(types, /githubToken:\s*string/u)
  assert.match(types, /privateKeyPath:\s*string/u)
  assert.match(defaults, /git:\s*\{[\s\S]*githubToken:\s*''[\s\S]*privateKeyPath:\s*''/u)
  assert.match(schema, /githubToken:\s*z\.string\(\)\.optional\(\)/u)
  assert.match(schema, /privateKeyPath:\s*z\.string\(\)\.optional\(\)/u)
  assert.match(normalizer, /githubToken:\s*input\?\.githubToken\?\.trim\(\)/u)
  assert.match(normalizer, /input\?\.privateKeyPath\?\.trim\(\)\s*\|\|/u)
  assert.match(normalizer, /input\?\.sshKeyPath\?\.trim\(\)\s*\|\|/u)
  assert.match(systemSection, /SettingsSection title=\{gitSettings\.title\}/u)
  assert.match(systemSection, /gitSettings\.githubToken/u)
  assert.match(systemSection, /gitSettings\.privateKeyPath/u)
  assert.match(systemSection, /type="password"/u)
  assert.doesNotMatch(systemSection, /gitSettings\.sshCommand/u)
  assert.doesNotMatch(systemSection, /title=\{gitSettings\.sshKeyPath\.label\}/u)
  assert.doesNotMatch(types, /sshCommand:\s*string/u)
  assert.doesNotMatch(schema, /sshCommand:\s*z\.string/u)
  assert.doesNotMatch(normalizer, /sshCommand:\s*input\?\.sshCommand/u)
  assert.match(settingsHook, /githubToken:\s*\{/u)
  assert.match(settingsHook, /privateKeyPath:\s*\{/u)
  assert.match(settingsHook, /setConfig\(\{ githubToken \}\)/u)
  assert.match(settingsHook, /setConfig\(\{ privateKeyPath, sshKeyPath: privateKeyPath \}\)/u)
  assert.match(zhMessages, /gitSettingsTitle: 'Git'/u)
  assert.match(zhMessages, /gitGithubTokenLabel: 'GitHub 个人访问令牌'/u)
  assert.match(zhMessages, /gitPrivateKeyPathLabel: 'SSH 私钥路径'/u)
  assert.match(enMessages, /gitSettingsTitle: 'Git'/u)
  assert.match(enMessages, /gitGithubTokenLabel: 'GitHub personal access token'/u)
  assert.match(enMessages, /gitPrivateKeyPathLabel: 'SSH private key path'/u)
})
