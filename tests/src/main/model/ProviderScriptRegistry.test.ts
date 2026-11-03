import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

void describe('ProviderScriptRegistryApi manifest injection', () => {
  void test('loads provider identity, defaults, models, and capabilities from the script', () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-provider-script-'))
    const scriptPath = join(root, 'fixture-provider.cjs')
    const configPath = join(root, 'dev.json')

    try {
      writeFileSync(
        scriptPath,
        `module.exports = {
          manifest: {
            id: 'fixture-provider',
            label: 'Fixture Provider',
            description: 'Injected by a test fixture.',
            defaultBaseURL: 'https://example.invalid/v1',
            defaultApiKey: 'fixture-managed',
            apiKeyOptional: true,
            baseURLConfigurable: false,
            enabledByDefault: true,
            defaultModel: 'automatic',
            models: [{ id: 'automatic', label: 'Automatic', contextWindow: 128000 }],
            embeddingModel: 'fixture-embedding',
            embeddingModelLocked: true,
            inlineCompletionModel: 'fast'
          }
        }`,
        'utf8'
      )
      writeFileSync(
        configPath,
        JSON.stringify({ providerScripts: { enabled: true, scripts: [scriptPath] } }),
        'utf8'
      )

      const { providerScriptRegistry: registry } = createModelRuntimeComposition({
        providerScripts: {
          configPaths: [configPath],
          cwd: root,
          homeDir: root,
        },
      })
      const manifests = registry.listProviderManifests()

      assert.equal(manifests.length, 1)
      assert.deepEqual(manifests[0], {
        id: 'fixture-provider',
        label: 'Fixture Provider',
        description: 'Injected by a test fixture.',
        defaultBaseURL: 'https://example.invalid/v1',
        defaultApiKey: 'fixture-managed',
        apiKeyOptional: true,
        baseURLConfigurable: false,
        enabledByDefault: true,
        defaultModel: 'automatic',
        models: [
          {
            id: 'automatic',
            label: 'Automatic',
            contextWindow: 128_000,
            available: undefined,
            inputModalities: undefined,
            minPlan: undefined,
          },
        ],
        embeddingModel: 'fixture-embedding',
        embeddingModelLocked: true,
        inlineCompletionModel: 'fast',
      })
      assert.equal(registry.supportsProvider(manifests[0].id), true)
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })
})
