import { describe, expect, test } from 'bun:test'

import type { Result as ResultValue } from '@velaros-ai/velaros/core/result'
import { Result } from '@velaros-ai/velaros/core/result'
import type {
  ListProviderModelsRequest,
  ProviderModelCatalog,
} from '@velaros-ai/velaros/model/contracts'

import { createProviderModelCatalogStore } from '../../../../../src/renderer/src/utils/model/providerModelCatalog.store'
import { getProviderValidationSignature } from '../../../../../src/renderer/src/utils/model/providerValidation.utils'

const FirstRequest: ListProviderModelsRequest = {
  provider: 'openai',
  apiKey: 'first-key',
  baseURL: 'https://first.example/v1',
  purpose: 'chat',
}
const SecondRequest: ListProviderModelsRequest = {
  provider: 'anthropic',
  apiKey: 'second-key',
  baseURL: 'https://second.example/v1',
  purpose: 'chat',
}

function fixture() {
  const validations = new Map<
    string,
    { revision: number; status: 'valid' | 'invalid' | 'checking' }
  >()
  const calls: Array<{
    request: ListProviderModelsRequest
    finish: (result: ResultValue<ProviderModelCatalog>) => void
  }> = []
  const remember = (signature: string, status: 'valid' | 'invalid' | 'checking'): void => {
    validations.set(signature, {
      revision: (validations.get(signature)?.revision ?? 0) + 1,
      status,
    })
  }
  const store = createProviderModelCatalogStore({
    load: (request) =>
      new Promise((finish) => {
        calls.push({ request, finish })
      }),
    validationRevision: (signature) => validations.get(signature)?.revision ?? 0,
    validationStatus: (signature) => validations.get(signature)?.status,
    rememberValidation: remember,
  })
  const resolve = (
    index: number,
    models: string[],
    source: 'remote' | 'preset' = 'remote',
    error?: string
  ): void => {
    calls[index].finish(
      Result.ok({
        provider: calls[index].request.provider,
        source,
        fetchedAt: Date.now(),
        error,
        models: models.map((id) => ({ id, label: id })),
      })
    )
  }
  return { store, calls, validations, remember, resolve }
}

async function flush(): Promise<void> {
  for (let step = 0; step < 6; step++) await Promise.resolve()
}

describe('shared remote provider catalogs', () => {
  test('a persisted invalid status is rechecked on startup instead of hiding a recovered service', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    const signature = getProviderValidationSignature(
      FirstRequest.provider,
      FirstRequest.apiKey,
      FirstRequest.baseURL
    )
    f.validations.set(signature, { revision: 0, status: 'invalid' })
    f.store.update(owner, [FirstRequest])
    await flush()
    expect(f.calls).toHaveLength(1)
    expect(f.store.read([FirstRequest]).pendingProviders).toEqual(['openai'])
    f.resolve(0, ['recovered-model'])
    await flush()
    expect(f.store.read([FirstRequest]).catalogs.openai?.models[0].id).toBe('recovered-model')
    expect(f.validations.get(signature)?.status).toBe('valid')
  })

  test('loads every configured service once and updates both mounted consumers', async () => {
    const f = fixture()
    const first = Symbol('first-workspace')
    const second = Symbol('second-workspace')
    let notifications = 0
    const unsubscribe = f.store.subscribe(() => {
      notifications++
    })
    f.store.update(first, [FirstRequest, SecondRequest])
    f.store.update(second, [FirstRequest, SecondRequest])
    await flush()
    expect(f.calls.map((call) => call.request.provider)).toEqual(['openai', 'anthropic'])
    f.resolve(0, ['new-remote-model'])
    f.resolve(1, ['other-remote-model'])
    await flush()
    expect(Object.keys(f.store.read([FirstRequest, SecondRequest]).catalogs)).toEqual([
      'openai',
      'anthropic',
    ])
    f.store.update(first, [FirstRequest, SecondRequest])
    expect(f.calls).toHaveLength(2)
    expect(notifications).toBeGreaterThan(0)
    unsubscribe()
    f.store.remove(first)
    expect(f.store.read([FirstRequest]).catalogs.openai?.models[0].id).toBe('new-remote-model')
  })

  test('clearing a configuration discards its late success and does not update Settings', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    f.store.update(owner, [FirstRequest])
    await flush()
    f.store.update(owner, [])
    f.resolve(0, ['old-model'])
    await flush()
    expect(f.store.read([FirstRequest]).catalogs).toEqual({})
    expect(f.validations.size).toBe(0)
  })

  test('a changed credential cannot reuse or be overwritten by the previous request', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    const next = {
      ...FirstRequest,
      apiKey: 'replacement-key',
      baseURL: 'https://replacement.example/v1',
    }
    f.store.update(owner, [FirstRequest])
    await flush()
    f.store.update(owner, [next])
    await flush()
    f.resolve(1, ['replacement-model'])
    f.resolve(0, ['old-model'])
    await flush()
    expect(f.store.read([next]).catalogs.openai?.models.map((model) => model.id)).toEqual([
      'replacement-model',
    ])
    expect(f.store.read([FirstRequest]).catalogs).toEqual({})
  })

  test('a failed refresh removes the service and changes the shared Settings status immediately', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    f.store.update(owner, [FirstRequest, SecondRequest])
    await flush()
    f.resolve(0, ['first-model'])
    f.resolve(1, ['second-model'])
    await flush()
    f.store.refresh(owner)
    await flush()
    f.resolve(2, [], 'remote', '401 invalid credentials')
    f.resolve(3, ['second-model'])
    await flush()
    expect(Object.keys(f.store.read([FirstRequest, SecondRequest]).catalogs)).toEqual(['anthropic'])
    expect(
      f.validations.get(
        getProviderValidationSignature(
          FirstRequest.provider,
          FirstRequest.apiKey,
          FirstRequest.baseURL
        )
      )?.status
    ).toBe('invalid')
    f.store.update(owner, [FirstRequest, SecondRequest])
    await flush()
    expect(f.calls).toHaveLength(4)
  })

  test('empty and preset catalogs never retain an old remote catalog', async () => {
    for (const source of ['remote', 'preset'] as const) {
      const f = fixture()
      const owner = Symbol('workspace')
      f.store.update(owner, [FirstRequest])
      await flush()
      f.resolve(0, ['old-model'])
      await flush()
      f.store.refresh(owner)
      await flush()
      f.resolve(1, source === 'preset' ? ['preset-model'] : [], source)
      await flush()
      expect(f.store.read([FirstRequest]).catalogs).toEqual({})
    }
  })

  test('late catalog responses cannot reverse a newer Settings validation', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    const signature = getProviderValidationSignature(
      FirstRequest.provider,
      FirstRequest.apiKey,
      FirstRequest.baseURL
    )
    f.store.update(owner, [FirstRequest])
    await flush()
    f.remember(signature, 'checking')
    f.resolve(0, ['old-model'])
    await flush()
    expect(f.validations.get(signature)?.status).toBe('checking')
    expect(f.store.read([FirstRequest]).catalogs).toEqual({})
    f.remember(signature, 'valid')
    f.store.update(owner, [FirstRequest])
    await flush()
    f.resolve(1, ['fresh-model'])
    await flush()
    expect(f.store.read([FirstRequest]).catalogs.openai?.models[0].id).toBe('fresh-model')
  })

  test('filters unavailable models and rejects a response for the wrong provider', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    f.store.update(owner, [FirstRequest])
    await flush()
    f.calls[0].finish(
      Result.ok({
        provider: 'openai',
        source: 'remote',
        fetchedAt: 1,
        models: [
          { id: 'auto', label: 'Auto' },
          { id: 'offline', label: 'Offline', available: false },
          { id: 'ready', label: 'Ready' },
        ],
      })
    )
    await flush()
    expect(f.store.read([FirstRequest]).catalogs.openai?.models.map((model) => model.id)).toEqual([
      'ready',
    ])
    f.store.refresh(owner)
    await flush()
    f.calls[1].finish(
      Result.ok({
        provider: 'anthropic',
        source: 'remote',
        fetchedAt: 2,
        models: [{ id: 'ready', label: 'Ready' }],
      })
    )
    await flush()
    expect(f.store.read([FirstRequest]).catalogs).toEqual({})
  })

  test('a completed newer validation starts its catalog without waiting for an older hung request', async () => {
    const f = fixture()
    const owner = Symbol('workspace')
    const signature = getProviderValidationSignature(
      FirstRequest.provider,
      FirstRequest.apiKey,
      FirstRequest.baseURL
    )
    f.store.update(owner, [FirstRequest])
    await flush()
    f.remember(signature, 'checking')
    f.store.update(owner, [FirstRequest])
    await flush()
    expect(f.calls).toHaveLength(1)
    f.remember(signature, 'valid')
    f.store.update(owner, [FirstRequest])
    await flush()
    expect(f.calls).toHaveLength(2)
    f.resolve(1, ['fresh-model'])
    await flush()
    f.resolve(0, ['old-model'])
    await flush()
    expect(f.store.read([FirstRequest]).catalogs.openai?.models[0].id).toBe('fresh-model')
  })
})
