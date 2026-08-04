
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { BundledAppResourcePluginIdList } from '../../../../../apps/desktop/src/shared/constants/appResourcePlugins'
import { AppResourcePluginService } from '../../../../../apps/desktop/src/main/resources/AppResourcePluginService'

const missingResolver = { resolve: () => null }

/** setEnabled 副作用链端口存根：目录测试只读 listCatalog，不触发启停。 */
const enablementStubs = {
  persistPluginEnabled: () => [],
  synchronizePluginRuntime: async () => undefined,
  broadcastCatalogChanged: () => undefined,
} as const

void describe('AppResourcePluginService marketplace catalog', () => {
  void test('publishes every supported plugin even when no runtime is installed', () => {
    const service = new AppResourcePluginService({
      ...enablementStubs,
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
      webAgentBridgeResolver: missingResolver,
      airJellyInjectorResolver: missingResolver,
      now: () => 123,
    })

    const catalog = service.listCatalog()

    assert.equal(catalog.generatedAt, 123)
    assert.deepEqual(
      catalog.plugins.map((plugin) => plugin.id),
      BundledAppResourcePluginIdList.filter(
        (id) => id !== 'airjelly-injector' && id !== 'web-agent-bridge'
      )
    )
    for (const plugin of catalog.plugins) {
      assert.equal(plugin.installed, false)
      assert.equal(plugin.enabled, false)
      assert.equal(plugin.canInstall, true)
      assert.equal(plugin.installSource, 'not-installed')
    }
  })

  void test('publishes the official injector only for verified official accounts', () => {
    const service = new AppResourcePluginService({
      ...enablementStubs,
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
      webAgentBridgeResolver: missingResolver,
      airJellyInjectorResolver: missingResolver,
      officialPluginAccess: () => true,
      now: () => 123,
    })

    const plugin = service
      .listCatalog()
      .plugins.find((candidate) => candidate.id === 'airjelly-injector')

    assert.ok(plugin)
    assert.equal(plugin.audience, 'official')
    assert.equal(plugin.publisher, 'VelarOS × AirJelly')
    assert.equal(plugin.upstreamUrl, undefined)
  })

  void test('publishes the webpage bridge only for an independently authorized account', () => {
    const service = new AppResourcePluginService({
      ...enablementStubs,
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
      webAgentBridgeResolver: missingResolver,
      airJellyInjectorResolver: missingResolver,
      webAgentBridgeAccess: () => true,
    })

    const plugin = service
      .listCatalog()
      .plugins.find((candidate) => candidate.id === 'web-agent-bridge')

    assert.ok(plugin)
    assert.equal(plugin.audience, 'authorized')
    assert.equal(plugin.publisher, 'VelarOS')
    assert.equal(plugin.status, 'missing')
    assert.equal(plugin.canInstall, true)
  })
})
