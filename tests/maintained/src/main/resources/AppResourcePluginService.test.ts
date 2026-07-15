import '../../../../../packages/core/src/extensions'

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppResourcePluginIdList } from '../../../../../packages/core/src/constants/appResourcePlugins'
import { AppResourcePluginService } from '../../../../../src/main/resources/AppResourcePluginService'

const missingResolver = { resolve: () => null }

void describe('AppResourcePluginService marketplace catalog', () => {
  void test('publishes every supported plugin even when no runtime is installed', () => {
    const service = new AppResourcePluginService({
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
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
    }
  })
})
