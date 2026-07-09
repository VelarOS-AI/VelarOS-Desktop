import '../../setup/bunExtensions'

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { providerScriptRegistry } from '@velaros/model-runtime'

import { ModelService } from '../../../src/main/model/Service'

afterEach(() => {
  providerScriptRegistry.configureSources({
    cwd: process.cwd(),
    homeDir: tmpdir(),
  })
})

function configurePurposeAwareAirJellyProviderScript(): void {
  const root = mkdtempSync(join(tmpdir(), 'velaros-airjelly-embedding-model-service-'))
  const velarosDir = join(root, '.velaros')
  const scriptsDir = join(velarosDir, 'provider-scripts')
  mkdirSync(scriptsDir, { recursive: true })
  writeFileSync(
    join(velarosDir, 'dev.json'),
    JSON.stringify({
      providerScripts: {
        enabled: true,
        scripts: ['provider-scripts/airjelly-provider.js'],
      },
    })
  )
  writeFileSync(
    join(scriptsDir, 'airjelly-provider.js'),
    `module.exports = () => ({
      providerId: 'airjelly',
      label: 'AirJelly',
      async listModels({ purpose }) {
        return purpose === 'embedding'
          ? [{ id: 'airjelly/default-embedding', label: 'AirJelly Default Embedding' }]
          : [{ id: 'auto', label: 'Auto' }]
      },
    })`
  )

  providerScriptRegistry.configureSources({
    cwd: root,
    homeDir: tmpdir(),
    configPaths: [join(velarosDir, 'dev.json')],
  })
}

describe('ModelService embedding model catalog', () => {
  test('passes embedding purpose through to provider scripts', async () => {
    configurePurposeAwareAirJellyProviderScript()

    const catalog = await new ModelService().listProviderModels({
      provider: 'airjelly',
      apiKey: '',
      baseURL: '',
      defaultModel: 'airjelly/default-embedding',
      purpose: 'embedding',
    })

    expect(catalog.models.map((model) => model.id)).toEqual(['airjelly/default-embedding'])
  })
})
