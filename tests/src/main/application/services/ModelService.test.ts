import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  ChatProviderId,
  ProviderModelCatalog,
  ProviderScriptManifest,
} from '@velaros-ai/velaros/model'

import { ModelService } from '../../../../../src/main/application/services/ModelService'
import { createTestModelProviderCollection } from '../../model/modelProviderFixture'

const Request = {
  provider: 'openai' as const,
  apiKey: 'fixture-key',
  baseURL: 'https://example.invalid/v1',
}

function fixture(manifests: readonly ProviderScriptManifest[] = []) {
  let catalog: ProviderModelCatalog = {
    provider: 'openai',
    source: 'remote',
    models: [{ id: 'remote-model', label: 'Remote' }],
    fetchedAt: 1,
  }
  let validation = { ok: true, message: null as Nullable<string> }
  const events: string[] = []
  const service = new ModelService({
    websiteOrigin: 'https://example.invalid',
    providerCollection: createTestModelProviderCollection(manifests),
    providerModelCatalogService: {
      setAttribution: () => undefined,
      validateProviderRuntime: async () => {
        events.push('validate')
        return validation
      },
      invalidateProviderModels: () => {
        events.push('invalidate')
      },
      listProviderModels: async () => {
        events.push('remote')
        return catalog
      },
    },
  })
  return {
    service,
    events,
    setCatalog: (value: ProviderModelCatalog) => {
      catalog = value
    },
    setValidation: (value: typeof validation) => {
      validation = value
    },
  }
}

void test('fresh remote catalogs and Settings validation share credential and model availability checks', async () => {
  const f = fixture()
  assert.equal((await f.service.listProviderModels(Request)).models[0].id, 'remote-model')
  assert.deepEqual(f.events, ['validate', 'invalidate', 'remote'])
  assert.deepEqual(await f.service.validateProviderRuntime(Request), { ok: true, message: null })
  for (const source of ['remote', 'preset'] as const) {
    f.setCatalog({
      provider: 'openai',
      source,
      models: source === 'preset' ? [{ id: 'preset-model', label: 'Preset' }] : [],
      fetchedAt: 2,
    })
    assert.equal((await f.service.validateProviderRuntime(Request)).ok, false)
  }
})

void test('an invalid key cannot use a public model endpoint to appear available', async () => {
  const f = fixture()
  f.setValidation({ ok: false, message: '401 invalid key' })
  const catalog = await f.service.listProviderModels(Request)
  assert.deepEqual(catalog.models, [])
  assert.equal(catalog.error, '401 invalid key')
  assert.deepEqual(f.events, ['validate'])
})

void test('provider boundaries apply before any remote request', async () => {
  const f = fixture()
  for (const provider of ['ollama', 'lmstudio', 'airjelly'] as const)
    await assert.rejects(
      f.service.listProviderModels({ ...Request, provider: provider as ChatProviderId })
    )
  assert.deepEqual(f.events, [])
})

void test('an enabled registered script cannot restore a provider outside the product boundary', async () => {
  const manifest: ProviderScriptManifest = {
    id: 'airjelly' as ChatProviderId,
    label: 'AirJelly',
    description: 'Fixture service',
    defaultBaseURL: 'https://example.invalid/v1',
    defaultApiKey: '',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault: true,
    defaultModel: 'legacy-model',
    models: [{ id: 'legacy-model', label: 'Legacy' }],
  }
  const collection = createTestModelProviderCollection([manifest])
  assert.equal(
    collection.listPresets().some((preset) => preset.id === manifest.id),
    true
  )
  const f = fixture([manifest])
  await assert.rejects(f.service.listProviderModels({ ...Request, provider: manifest.id }))
  assert.deepEqual(f.events, [])
})
