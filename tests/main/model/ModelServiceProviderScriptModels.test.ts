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

function configureThrowingAirJellyProviderScript(): void {
  const root = mkdtempSync(join(tmpdir(), 'velaros-airjelly-model-service-'))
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
      async listModels() {
        throw new Error('fetch failed')
      },
    })`
  )

  providerScriptRegistry.configureSources({
    cwd: root,
    homeDir: tmpdir(),
    configPaths: [join(velarosDir, 'dev.json')],
  })
}

describe('ModelService provider script model catalog', () => {
  test('falls back to AirJelly preset models when the script catalog fetch fails', async () => {
    configureThrowingAirJellyProviderScript()

    const catalog = await new ModelService().listProviderModels({
      provider: 'airjelly',
      apiKey: '',
      baseURL: '',
      defaultModel: 'auto',
    })

    expect(catalog.source).toBe('preset')
    expect(catalog.error).toBeUndefined()
    expect(catalog.models.map((model) => model.id)).toEqual(['auto', 'lite', 'pro', 'ultra'])
    expect(catalog.models.map((model) => model.label)).toEqual(['Auto', 'Lite', 'Pro', 'Ultra'])
  })
})
