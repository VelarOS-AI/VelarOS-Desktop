import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { WebAgentBridgeModArtifactStore } from '@mods/web-agent-bridge/main/WebAgentBridgeModArtifactStore'

void describe('WebAgentBridgeModArtifactStore', () => {
  void test('accepts only a ChatGPT plugin package with a matching MV3 extension', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-web-agent-bridge-mod-'))
    const extensionRoot = join(root, 'extension')
    try {
      await mkdir(extensionRoot)
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({
          name: '@velaros/plugin-chatgpt',
          version: '0.8.1',
        })
      )
      await writeFile(
        join(extensionRoot, 'manifest.json'),
        JSON.stringify({ manifest_version: 3, version: '0.8.1' })
      )

      const store = new WebAgentBridgeModArtifactStore(() => [root])
      assert.deepEqual(store.resolve(), {
        packageRoot: root,
        extensionRoot,
        version: '0.8.1',
      })

      await writeFile(
        join(extensionRoot, 'manifest.json'),
        JSON.stringify({ manifest_version: 3, version: '0.8.0' })
      )
      assert.equal(store.resolve(), null)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
