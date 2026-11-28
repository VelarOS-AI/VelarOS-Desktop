import { expect, test } from 'bun:test'

import { webOperations } from '@velaros-ai/capabilities/web'

import { WebSearchSettingsService } from '../../../../../src/main/application/services/WebSearchSettingsService'
import {
  type StoredWebSearchSettings,
  WebSearchSettingsUpdateSchema,
} from '../../../../../src/main/domain/rules/WebSearchSettingsRules'

test('custom settings verify the gateway, keep credentials out of receipts and require a new key for a new URL', async () => {
  let settings: StoredWebSearchSettings = { provider: 'browser', tavilyApiKey: '', custom: null }
  const calls: string[] = []
  const service = new WebSearchSettingsService(
    { read: () => structuredClone(settings), write: (value) => (settings = value) },
    async () => Response.json({ key: { usage: 0 } }),
    (connection) =>
      webOperations.search(
        { query: 'probe', limit: 1 },
        {
          abortSignal: new AbortController().signal,
          web: {
            openPage: () => Promise.reject(new Error('Gateway search opened the browser')),
            searchEngine: () => 'bing',
            searchApi: () => connection,
            fetchSearchApi: async (url, init) => {
              calls.push(String(url))
              expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-key')
              expect(JSON.parse(String(init?.body))).toEqual({ query: 'probe', max_results: 1 })
              return Response.json({ results: [] })
            },
          },
        }
      )
  )
  const custom = {
    provider: 'custom',
    action: 'save',
    name: 'FreeLLMAPI',
    endpoint: 'https://example.com/freellm/v1/search',
    apiKey: 'test-key',
  } as const
  const expected = { name: custom.name, endpoint: custom.endpoint }
  expect(await service.update(WebSearchSettingsUpdateSchema.parse(custom))).toEqual({
    provider: 'custom',
    tavilyConfigured: false,
    custom: expected,
  })
  expect(service.getApiConnection()).toEqual({
    provider: 'custom',
    endpoint: custom.endpoint,
    apiKey: custom.apiKey,
  })
  await expect(
    service.update({ ...custom, endpoint: 'https://other.example/search', apiKey: '' })
  ).rejects.toMatchObject({ code: 'VALIDATION' })
  expect(await service.update({ action: 'select', provider: 'browser' })).toMatchObject({
    provider: 'browser',
    custom: expected,
  })
  expect(service.getApiConnection()).toBeNull()
  await service.update({ action: 'select', provider: 'custom' })
  expect(service.getApiConnection()).toMatchObject({ provider: 'custom' })
  expect(calls).toEqual([custom.endpoint])
})

test('Tavily validates the key and a newer removal supersedes a pending save', async () => {
  let settings: StoredWebSearchSettings = {
    provider: 'tavily',
    tavilyApiKey: 'current-key',
    custom: null,
  }
  const pending = Promise.withResolvers<Response>()
  const service = new WebSearchSettingsService(
    { read: () => structuredClone(settings), write: (value) => (settings = value) },
    async (url, init) => {
      expect(url).toBe('https://api.tavily.com/usage')
      const key = new Headers(init?.headers).get('Authorization')
      return key === 'Bearer rejected-key' ? new Response(null, { status: 401 }) : pending.promise
    },
    () => Promise.reject(new Error('Tavily used the custom verifier'))
  )
  await expect(
    service.update({ action: 'save', provider: 'tavily', apiKey: 'rejected-key' })
  ).rejects.toMatchObject({ code: 'AUTH' })
  expect(service.getApiConnection()).toMatchObject({ provider: 'tavily', apiKey: 'current-key' })
  const save = service.update({ action: 'save', provider: 'tavily', apiKey: 'pending-key' })
  expect(await service.update({ action: 'remove', provider: 'tavily' })).toMatchObject({
    provider: 'browser',
    tavilyConfigured: false,
  })
  pending.resolve(Response.json({ key: { usage: 0 } }))
  await expect(save).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(service.getApiConnection()).toBeNull()
})
