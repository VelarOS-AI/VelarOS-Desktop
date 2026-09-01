import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { type AppResourcePluginRecord, SettingsTabRouteIds } from '@velaros/ipc'

import { getMarketplacePluginRecords } from '../../../../../../src/renderer/src/hooks/settings/appResourcePluginMarketplace.pure'

const missingPlugin: AppResourcePluginRecord = {
  id: 'computeruse',
  category: 'desktop-control',
  status: 'missing',
  installed: false,
  enabled: false,
  installSource: 'not-installed',
  canInstall: true,
  fallbackAvailable: false,
  missingReason: 'computeruse-resource-missing',
  publisher: 'PyAutoGUI',
  upstreamUrl: 'https://github.com/asweigart/pyautogui',
  capabilities: [{ id: 'desktop-control', status: 'disabled' }],
  systemPermissions: [],
}

void describe('plugin marketplace records', () => {
  void test('keeps the Plugins tab as a direct route for Computer Use discovery', () => {
    assert.ok(SettingsTabRouteIds.includes('plugins'))
  })

  void test('keeps an uninstalled supported plugin visible', () => {
    const plugins = getMarketplacePluginRecords({ generatedAt: 123, plugins: [missingPlugin] })

    assert.equal(plugins.length, 1)
    assert.equal(plugins[0]?.id, 'computeruse')
    assert.equal(plugins[0]?.installed, false)
    assert.equal(plugins[0]?.canInstall, true)
  })
})
