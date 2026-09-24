import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { ChatGptPluginResolver } from '../../../../../src/main/platform/infrastructure/resources/ChatGptPluginResolver'

void describe('ChatGptPluginResolver', () => {
  void test('accepts only a ChatGPT plugin package with a matching MV3 extension', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-chatgpt-plugin-'))
    const packageRoot = join(root, 'chatgpt')
    const extensionRoot = join(packageRoot, 'extension')
    try {
      await mkdir(extensionRoot, { recursive: true })
      await writeFile(
        join(packageRoot, 'package.json'),
        JSON.stringify({
          name: '@velaros/plugin-chatgpt',
          version: '0.8.1',
        })
      )
      await writeFile(
        join(extensionRoot, 'manifest.json'),
        JSON.stringify({ manifest_version: 3, version: '0.8.1' })
      )

      let disabled = false
      const store = new ChatGptPluginResolver({
        resourceRoots: () => [root],
        isDisabled: () => disabled,
      })
      assert.deepEqual(store.resolve(), {
        packageRoot,
        extensionRoot,
        version: '0.8.1',
      })

      disabled = true
      assert.equal(store.resolve(), null)
      assert.equal(store.resolveIgnoringDisabled()?.packageRoot, packageRoot)
      disabled = false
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
