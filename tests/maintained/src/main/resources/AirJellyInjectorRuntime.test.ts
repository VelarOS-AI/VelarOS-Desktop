import assert from 'node:assert/strict'
import { createCipheriv, createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { CloudOfficialPluginUnlock } from '@velaros/ipc'
import { ModelProviderCollection, type ChatProviderId } from '@velaros-ai/model'
import { ProviderScriptRegistry } from '@velaros-ai/model/node'

import {
  AirJellyDefaultChatModel,
  AirJellyInjectorRuntime,
} from '../../../../../apps/desktop/src/main/resources/AirJellyInjectorRuntime'
import type { AirJellyInjectorRuntimeSpec } from '../../../../../apps/desktop/src/main/storage/resources/AirJellyInjectorArtifactStore'

const AirJellyProviderId = 'airjelly' as ChatProviderId

void describe('AirJellyInjectorRuntime', () => {
  void test('uses Ultra as the shared settings and chat default', () => {
    assert.equal(AirJellyDefaultChatModel, 'ultra')
  })

  void test('keeps ciphertext on disk, registers from memory, and revokes on access loss', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-airjelly-injector-'))
    try {
      const key = Buffer.alloc(32, 7)
      const iv = Buffer.alloc(12, 9)
      const aad = 'velaros-official-plugin-v1:airjelly-injector:0.1.0:test-key'
      const source = Buffer.from(`
        module.exports = {
          manifest: {
            id: 'airjelly',
            label: 'AirJelly',
            description: 'Test connector',
            defaultModel: 'ultra',
            models: [
              { id: 'auto', label: 'Auto' },
              { id: 'lite', label: 'Lite' },
              { id: 'pro', label: 'Pro' },
              { id: 'ultra', label: 'Ultra' }
            ]
          }
        }
      `)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(aad))
      const ciphertext = Buffer.concat([cipher.update(source), cipher.final()])
      const authTag = cipher.getAuthTag()
      const encryptedEntryPath = join(root, 'injector.enc')
      await writeFile(encryptedEntryPath, ciphertext)

      let installed = true
      const spec: AirJellyInjectorRuntimeSpec = {
        packageRoot: root,
        manifestPath: join(root, 'plugin.json'),
        encryptedEntryPath,
        version: '0.1.0',
        encryption: {
          algorithm: 'aes-256-gcm',
          keyId: 'test-key',
          ivBase64: iv.toString('base64'),
          authTagBase64: authTag.toString('base64'),
          aad,
          plaintextSha256: sha256(source),
          ciphertextSha256: sha256(ciphertext),
        },
      }
      const registry = new ProviderScriptRegistry({
        cwd: root,
        homeDir: root,
        configPaths: [],
      })
      let refreshes = 0
      let changes = 0
      const runtime = new AirJellyInjectorRuntime({
        cloud: {
          async unlockOfficialPlugin(): Promise<CloudOfficialPluginUnlock> {
            return {
              algorithm: 'aes-256-gcm',
              keyId: 'test-key',
              keyBase64: key.toString('base64'),
            }
          },
        },
        config: {
          refreshProviderScriptAvailability() {
            refreshes += 1
          },
        },
        registry,
        artifactStore: {
          resolve: () => (installed ? spec : null),
          readEncryptedEntry: async () => Buffer.from(ciphertext),
        },
        onChanged: () => {
          changes += 1
        },
      })

      await runtime.setOfficialAccess(true)
      assert.equal(registry.supportsProvider(AirJellyProviderId), true)
      assert.equal(
        new ModelProviderCollection(registry).resolveModelSelection(
          AirJellyProviderId,
          AirJellyDefaultChatModel
        ).model,
        'ultra'
      )
      assert.equal(refreshes, 1)
      assert.equal(changes, 1)

      installed = false
      await runtime.synchronize()
      assert.equal(registry.supportsProvider(AirJellyProviderId), false)
      assert.equal(refreshes, 2)
      assert.equal(changes, 2)

      registry.registerSource({
        source: source.toString('utf8').replace("defaultModel: 'ultra'", "defaultModel: 'pro'"),
        scriptPath: join(root, 'developer-airjelly.js'),
      })
      await runtime.synchronize()
      assert.equal(registry.supportsProvider(AirJellyProviderId), true)
      assert.equal(
        new ModelProviderCollection(registry).requireCatalog(AirJellyProviderId).defaultModel,
        'pro'
      )
      assert.equal(refreshes, 2)
      assert.equal(changes, 2)

      installed = true
      await runtime.synchronize()
      assert.equal(
        new ModelProviderCollection(registry).requireCatalog(AirJellyProviderId).defaultModel,
        'ultra'
      )
      registry.registerSource({
        source: source.toString('utf8').replace("defaultModel: 'ultra'", "defaultModel: 'pro'"),
        scriptPath: join(root, 'replacement-airjelly.js'),
      })
      installed = false
      await runtime.synchronize()
      assert.equal(
        new ModelProviderCollection(registry).requireCatalog(AirJellyProviderId).defaultModel,
        'pro'
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}
