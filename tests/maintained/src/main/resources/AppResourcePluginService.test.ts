import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { AppResourcePluginCatalog, AppResourcePluginId } from '@velaros/ipc'
import { AppResourcePluginIdList } from '../../../../../src/shared/constants/appResourcePlugins'
import { AppResourcePluginService } from '../../../../../src/main/platform/infrastructure/resources/AppResourcePluginService'
import { AppResourceRuntimeRegistry } from '../../../../../src/main/platform/infrastructure/resources/AppResourceRuntimeRegistry'

void describe('AppResourcePluginService marketplace catalog', () => {
  void test('publishes every supported plugin even when no runtime is installed', () => {
    const service = new AppResourcePluginService({
      runtime: new AppResourceRuntimeRegistry(),
      readInstalledRuntime: () => null,
      installState: () => null,
      userInstallRoot: () => '/user/resources',
      persistPluginEnabled: () => [],
      synchronizePluginRuntime: async () => undefined,
      broadcastCatalogChanged: () => undefined,
      now: () => 123,
    })
    const catalog = service.listCatalog()
    assert.equal(catalog.generatedAt, 123)
    assert.deepEqual(
      catalog.plugins.map((plugin) => plugin.id),
      AppResourcePluginIdList
    )
    for (const plugin of catalog.plugins) {
      assert.equal(plugin.installed, false)
      assert.equal(plugin.enabled, false)
      assert.equal(plugin.canInstall, true)
      assert.equal(plugin.installSource, 'not-installed')
      assert.deepEqual(plugin.systemPermissions, [])
    }
  })

  void test('persists enablement, updates the live registry, then synchronizes and broadcasts', () => {
    const runtime = new AppResourceRuntimeRegistry()
    const events: string[] = []
    const broadcasts: AppResourcePluginCatalog[] = []
    let disabled: AppResourcePluginId[] = []
    const service = new AppResourcePluginService({
      runtime,
      readInstalledRuntime: (id) =>
        id === 'computeruse'
          ? {
              command: '/plugin/python',
              packageRoot: '/user/resources/computer-use',
              version: '1.0.0',
            }
          : null,
      installState: () => null,
      userInstallRoot: () => '/user/resources',
      persistPluginEnabled: (id, enabled) => {
        events.push('persist')
        disabled = enabled ? [] : [id]
        return disabled
      },
      synchronizePluginRuntime: async (id) => {
        events.push(`synchronize:${runtime.isDisabled(id)}`)
      },
      broadcastCatalogChanged: (catalog) => {
        events.push('broadcast')
        broadcasts.push(catalog)
      },
    })
    assert.deepEqual(service.listCatalog().plugins[2]?.systemPermissions, [
      'screenRecording',
      'accessibility',
    ])
    const catalog = service.setEnabled('computeruse', false)
    assert.deepEqual(events, ['persist', 'synchronize:true', 'broadcast'])
    assert.equal(broadcasts[0], catalog)
    assert.deepEqual(catalog.plugins[2]?.systemPermissions, [])
    assert.equal(catalog.plugins[2]?.status, 'disabled')
    assert.equal(catalog.plugins[2]?.installed, true)
    assert.equal(catalog.plugins[2]?.installSource, 'user-data')
    assert.deepEqual(service.setEnabled('computeruse', true).plugins[2]?.systemPermissions, [
      'screenRecording',
      'accessibility',
    ])
  })

  void test('a neighboring directory is not mistaken for the user install root', () => {
    const service = new AppResourcePluginService({
      runtime: new AppResourceRuntimeRegistry(),
      readInstalledRuntime: () => ({ packageRoot: '/user/resources-other/plugin' }),
      installState: () => null,
      userInstallRoot: () => '/user/resources',
      persistPluginEnabled: () => [],
      synchronizePluginRuntime: async () => undefined,
      broadcastCatalogChanged: () => undefined,
    })
    assert.equal(service.listCatalog().plugins[0]?.installSource, 'node-package')
  })
})
