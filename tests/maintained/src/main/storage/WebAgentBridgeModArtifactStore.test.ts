import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  WebAgentBridgeModArtifactStore,
} from '../../../../../apps/desktop/src/main/storage/resources/WebAgentBridgeModArtifactStore'

void describe('WebAgentBridgeModArtifactStore', () => {
  void test('accepts only the bundled Mod envelope with a matching MV3 extension', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-web-agent-bridge-mod-'))
    const extensionRoot = join(root, 'extension')
    try {
      await mkdir(extensionRoot)
      await writeFile(
        join(root, 'velaros.mod.json'),
        JSON.stringify({
          module: {
            id: 'velaros.web-agent-bridge',
            version: '0.8.1',
            provides: ['velaros.web-agent-bridge', 'velaros.agent'],
          },
          agent: {
            id: 'velaros.web-agent-bridge',
            version: '0.8.1',
            trust: 'bundled-official',
          },
          ui: null,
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
