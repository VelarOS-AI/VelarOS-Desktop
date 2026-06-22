/**
 * @test-meta
 * title: 设置页插件市场入口
 * summary: 验证插件市场 tab、IPC 入口、文案和面板接线存在。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')
const SettingsRouteContractPath = resolve(
  RendererRoot,
  'pages/registry/settingsRouteContract.ts'
)
const SettingsPageTabsPath = resolve(RendererRoot, 'pages/registry/settingsPageTabs.tsx')
const RendererIpcPath = resolve(RendererRoot, 'ipc/index.ts')
const MarketplacePanelPath = resolve(
  RendererRoot,
  'components/settings/sections/AppResourcePluginMarketplacePanel.tsx'
)
const ZhCnMessagesPath = resolve(RendererRoot, 'i18n/messages/zh-CN.ts')
const EnUsMessagesPath = resolve(RendererRoot, 'i18n/messages/en-US.ts')
const IpcChannelsPath = resolve(TestDir, '../../../../packages/ipc/src/channels.ts')
const IpcContractPath = resolve(TestDir, '../../../../packages/ipc/src/rendererIpcContract.ts')

test('settings registers plugin marketplace tab and IPC method', () => {
  const routeContract = readFileSync(SettingsRouteContractPath, 'utf8')
  const pageTabs = readFileSync(SettingsPageTabsPath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcPath, 'utf8')
  const ipcChannels = readFileSync(IpcChannelsPath, 'utf8')
  const ipcContract = readFileSync(IpcContractPath, 'utf8')

  assert.match(routeContract, /value: 'plugins'[\s\S]*?labelKey: 'settings\.tabPlugins'/u)
  assert.match(pageTabs, /plugins: \(\) => <AppResourcePluginMarketplacePanel \/>/u)
  assert.match(ipcChannels, /System_ListAppResourcePlugins = 'system:list-app-resource-plugins'/u)
  assert.match(rendererIpc, /listAppResourcePlugins: \(\) => invokeIpc\(IpcChannel\.System_ListAppResourcePlugins\)/u)
  assert.match(ipcContract, /listAppResourcePlugins: \(\) => Promise<Result<AppResourcePluginCatalog>>/u)
})

test('plugin marketplace panel uses unified resource status view model', () => {
  const panel = readFileSync(MarketplacePanelPath, 'utf8')
  const zhCn = readFileSync(ZhCnMessagesPath, 'utf8')
  const enUs = readFileSync(EnUsMessagesPath, 'utf8')

  assert.match(panel, /useAppResourcePluginSettings/u)
  assert.match(panel, /plugin\.capabilities\.map/u)
  assert.match(panel, /plugin\.installActionLabel/u)

  for (const source of [zhCn, enUs]) {
    assert.match(source, /tabPlugins:/u)
    assert.match(source, /pluginMarketplaceTitle:/u)
    assert.match(source, /pluginCodeGraphTitle:/u)
    assert.match(source, /pluginMarkItDownTitle:/u)
    assert.match(source, /pluginCloakBrowserTitle:/u)
    assert.match(source, /pluginCapabilityBackgroundBrowserDelegate:/u)
  }
})
