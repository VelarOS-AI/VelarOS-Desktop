import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppResourcePluginIdList } from '../../../../../src/shared/constants/appResourcePlugins'
import { AppResourcePluginService } from '../../../../../src/main/resources/AppResourcePluginService'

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
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
      lanceDbResolver: missingResolver,
      claudeAgentResolver: missingResolver,
      codexAgentResolver: missingResolver,
      chatGptResolver: missingResolver,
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

  void test('registers system permissions only while the owning plugin is available', () => {
    const computerUseSpec = {
      pythonCommand: '/plugin/python',
      helperScript: '/plugin/helper.py',
      runtimeDir: '/plugin',
      packageRoot: '/plugin/computeruse',
      version: '1.0.0',
      bundledVenv: true,
    }
    const service = new AppResourcePluginService({
      ...enablementStubs,
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      computerUseResolver: { resolve: () => computerUseSpec },
      whisperResolver: missingResolver,
      lanceDbResolver: missingResolver,
      claudeAgentResolver: missingResolver,
      codexAgentResolver: missingResolver,
      chatGptResolver: missingResolver,
    })

    const computerUse = service.listCatalog().plugins.find((plugin) => plugin.id === 'computeruse')
    assert.deepEqual(computerUse?.systemPermissions, ['screenRecording', 'accessibility'])
  })
})
