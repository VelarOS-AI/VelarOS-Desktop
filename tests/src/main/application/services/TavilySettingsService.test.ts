import { expect, test } from 'bun:test'

import { TavilySettingsService } from '../../../../../src/main/application/services/TavilySettingsService'

test('Tavily replaces the stored key only after the usage endpoint accepts it', async () => {
  let storedKey = 'previous-key'
  const pending = Promise.withResolvers<Response>()
  const service = new TavilySettingsService(
    {
      getApiKey: () => storedKey,
      setApiKey: (key) => {
        storedKey = key
      },
    },
    (url, init) => {
      expect(url).toBe('https://api.tavily.com/usage')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer next-key')
      expect(init?.redirect).toBe('error')
      return pending.promise
    }
  )

  const saved = service.setApiKey('next-key')
  expect(storedKey).toBe('previous-key')
  pending.resolve(Response.json({ key: { usage: 0 } }))
  expect(await saved).toBe(true)
  expect(storedKey).toBe('next-key')
})

test('Tavily retains the current key after a rejected credential or a malformed response', async () => {
  for (const [response, code] of [
    [new Response(null, { status: 401 }), 'AUTH'],
    [Response.json({}), 'NETWORK'],
    [new Response(null, { status: 429 }), 'NETWORK'],
  ] as const) {
    const service = new TavilySettingsService(
      {
        getApiKey: () => 'previous-key',
        setApiKey: () => {
          throw new Error('Unexpected credential write')
        },
      },
      async () => response
    )

    await expect(service.setApiKey('replacement')).rejects.toMatchObject({ code })
    expect(service.isConfigured()).toBe(true)
  }
})

test('Tavily removal does not contact the service and supersedes a pending verification', async () => {
  let storedKey = 'previous-key'
  let requests = 0
  const pending = Promise.withResolvers<Response>()
  const service = new TavilySettingsService(
    {
      getApiKey: () => storedKey,
      setApiKey: (key) => {
        storedKey = key
      },
    },
    () => {
      requests++
      return pending.promise
    }
  )

  const pendingWrite = service.setApiKey('replacement')
  expect(await service.setApiKey('')).toBe(false)
  pending.resolve(Response.json({ key: { usage: 0 } }))
  await expect(pendingWrite).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(requests).toBe(1)
  expect(service.isConfigured()).toBe(false)
})
