import '../../../../../packages/core/src/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { ProviderScriptRegistry } from '@velaros/model-runtime'

import {
  WebAgentBridgePluginRuntime,
  WebAgentBridgeProviderId,
} from '../../../../../src/main/resources/WebAgentBridgePluginRuntime'
import type { WebAgentBridgeRuntimeSpec } from '../../../../../src/main/storage/resources/WebAgentBridgeArtifactStore'

void describe('WebAgentBridgePluginRuntime', () => {
  void test('injects the optional provider only while account access and the plugin are enabled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-web-agent-bridge-'))
    try {
      const providerScriptPath = join(root, 'provider-script.js')
      await writeFile(
        providerScriptPath,
        `module.exports = {
          manifest: {
            id: 'web-remote',
            label: '网页远程',
            description: 'Test webpage bridge provider',
            defaultModel: 'chatgpt-web',
            models: [{ id: 'chatgpt-web', label: 'ChatGPT Web' }]
          },
          validate() {}
        }`,
        'utf8'
      )
      const spec: WebAgentBridgeRuntimeSpec = {
        packageRoot: root,
        extensionRoot: join(root, 'extension'),
        providerScriptPath,
        version: '0.1.0',
      }
      let installed = true
      let refreshes = 0
      const registry = new ProviderScriptRegistry({ cwd: root, homeDir: root, configPaths: [] })
      const runtime = new WebAgentBridgePluginRuntime({
        config: {
          refreshProviderScriptAvailability() {
            refreshes += 1
          },
        },
        registry,
        artifactStore: { resolve: () => (installed ? spec : null) },
      })

      assert.equal(registry.supportsProvider(WebAgentBridgeProviderId), false)
      await runtime.setAccess(true)
      assert.equal(registry.supportsProvider(WebAgentBridgeProviderId), true)
      assert.equal(
        registry.requireProviderScript(WebAgentBridgeProviderId).manifest.defaultModel,
        'chatgpt-web'
      )

      installed = false
      await runtime.synchronize()
      assert.equal(registry.supportsProvider(WebAgentBridgeProviderId), false)
      assert.equal(refreshes, 2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
