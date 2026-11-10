import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, test } from 'node:test'

import { createCloudEndpointResolver } from '../../../../src/main/application/services/CloudEndpointResolver'
import { type CloudRoutingManifestStoreApi } from '../../../../src/main/application/state/CloudRoutingManifestStore'
import { canonicalizeCloudRoutingManifest } from '../../../../src/main/domain/rules/AccountRouting'
import {
  type CloudRoutingManifestPayload,
  type SignedCloudRoutingManifest,
} from '../../../../src/main/domain/types/AccountTypes'

void describe('CloudEndpointResolver', () => {
  void test('accepts a signed market manifest and orders an extensible origin list', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    let cachedManifest: unknown = null
    const manifestStore: CloudRoutingManifestStoreApi = {
      load: async () => cachedManifest,
      save: async (value) => {
        cachedManifest = value
      },
    }
    const payload: CloudRoutingManifestPayload = {
      schemaVersion: 1,
      revision: 4,
      market: 'cn',
      issuedAt: '2026-07-14T00:00:00.000Z',
      expiresAt: '2026-08-14T00:00:00.000Z',
      cloudOrigins: [
        {
          id: 'future-secondary',
          baseUrl: 'https://secondary.example.com/api',
          priority: 50,
          enabled: true,
          dataSourceId: 'shared-source',
        },
        {
          id: 'current-primary',
          baseUrl: 'https://8.152.209.233/api',
          priority: 100,
          enabled: true,
          dataSourceId: 'shared-source',
        },
      ],
    }
    const manifest: SignedCloudRoutingManifest = {
      ...payload,
      attestation: {
        algorithm: 'ed25519',
        keyId: 'routing-test',
        signature: sign(
          null,
          Buffer.from(canonicalizeCloudRoutingManifest(payload), 'utf8'),
          privateKey
        ).toString('base64url'),
      },
    }
    const resolver = createCloudEndpointResolver({
      market: 'cn',
      embeddedBaseUrl: 'https://embedded.example.com/api',
      manifestUrls: ['https://config.example.com/routing.json'],
      routingPublicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      minimumRevision: 2,
      manifestStore,
      now: () => new Date('2026-07-15T00:00:00.000Z'),
      fetchImpl: (async () => Response.json(manifest)) as typeof fetch,
    })

    assert.deepEqual(await resolver.candidates(), [
      'https://8.152.209.233/api',
      'https://secondary.example.com/api',
      'https://embedded.example.com/api',
    ])
    resolver.markHealthy('https://secondary.example.com/api')
    assert.equal(resolver.currentBaseUrl(), 'https://secondary.example.com/api')
  })

  void test('uses the official market domain when a manifest exposes a source IP', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const payload: CloudRoutingManifestPayload = {
      schemaVersion: 1,
      revision: 4,
      market: 'cn',
      issuedAt: '2026-07-14T00:00:00.000Z',
      expiresAt: '2026-08-14T00:00:00.000Z',
      cloudOrigins: [
        {
          id: 'current-primary',
          baseUrl: 'https://8.152.209.233/api',
          priority: 100,
          enabled: true,
          dataSourceId: 'shared-source',
        },
      ],
      websiteBaseUrl: 'https://8.152.209.233',
    }
    const manifest: SignedCloudRoutingManifest = {
      ...payload,
      attestation: {
        algorithm: 'ed25519',
        keyId: 'routing-test',
        signature: sign(
          null,
          Buffer.from(canonicalizeCloudRoutingManifest(payload), 'utf8'),
          privateKey
        ).toString('base64url'),
      },
    }
    const resolver = createCloudEndpointResolver({
      market: 'cn',
      embeddedBaseUrl: 'https://embedded.example.com/api',
      manifestUrls: ['https://config.example.com/routing.json'],
      routingPublicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      minimumRevision: 2,
      manifestStore: {
        load: async () => manifest,
        save: async () => undefined,
      },
      now: () => new Date('2026-07-15T00:00:00.000Z'),
      fetchImpl: (async () => Response.json(manifest)) as typeof fetch,
    })

    await resolver.candidates()
    assert.equal(resolver.currentWebsiteOrigin('https://velaros.cn'), 'https://velaros.cn')
    assert.equal(
      resolver.currentWebsiteOrigin('https://velaros.cn', 'global'),
      'https://global.velaros.cn'
    )
  })
})

/** 固定的外部签名字节，避免签发与验签复用同一转换掩盖协议变化。 */
function routingFixture() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const wire =
    '{"cloudOrigins":[{"baseUrl":"https://primary.example.com/api","dataSourceId":"shared","enabled":true,"id":"primary","priority":100}],"expiresAt":"2026-08-14T00:00:00.000Z","issuedAt":"2026-07-14T00:00:00.000Z","market":"cn","revision":4,"schemaVersion":1}'
  const signed = (bytes: string): SignedCloudRoutingManifest => ({
    ...JSON.parse(bytes),
    attestation: {
      algorithm: 'ed25519',
      keyId: 'fixture',
      signature: sign(null, Buffer.from(bytes), privateKey).toString('base64url'),
    },
  })
  return {
    wire,
    signed,
    options: {
      market: 'cn' as const,
      embeddedBaseUrl: 'https://embedded.example.com/api',
      manifestUrls: [] as string[],
      routingPublicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      minimumRevision: 2,
      now: () => new Date('2026-07-15T00:00:00.000Z'),
    },
  }
}

void test('concurrent callers wait for the same signed cache before choosing routes', async () => {
  const fixture = routingFixture()
  const cache = Promise.withResolvers<unknown>()
  let reads = 0
  let completed = 0
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    manifestStore: {
      load: () => {
        reads++
        return cache.promise
      },
      save: async () => {},
    },
  })
  const first = resolver.candidates().then((value) => {
    completed++
    return value
  })
  const second = resolver.candidates().then((value) => {
    completed++
    return value
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(reads, 1)
  assert.equal(completed, 0)
  cache.resolve(fixture.signed(fixture.wire))
  assert.deepEqual(await first, [
    'https://primary.example.com/api',
    fixture.options.embeddedBaseUrl,
  ])
  assert.deepEqual(await second, await first)
})

void test('concurrent callers share the in-flight refresh before returning cached candidates', async () => {
  const fixture = routingFixture()
  const entered = Promise.withResolvers<void>()
  const fetched = Promise.withResolvers<Response>()
  let requests = 0
  let completed = 0
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    manifestUrls: ['https://config.example.com/routing.json'],
    manifestStore: {
      load: async () => fixture.signed(fixture.wire.replace('"revision":4', '"revision":3')),
      save: async () => {},
    },
    fetchImpl: (async () => {
      requests++
      entered.resolve()
      return fetched.promise
    }) as typeof fetch,
  })
  const first = resolver.candidates().then((value) => {
    completed++
    return value
  })
  await entered.promise
  const second = resolver.candidates().then((value) => {
    completed++
    return value
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(completed, 0)
  assert.equal(requests, 1)
  fetched.resolve(
    Response.json(fixture.signed(fixture.wire.replace('primary.example.com', 'next.example.com')))
  )
  assert.deepEqual(await first, ['https://next.example.com/api', fixture.options.embeddedBaseUrl])
  assert.deepEqual(await second, await first)
})

void test('late health reports cannot restore a source removed by a signed manifest', async () => {
  const fixture = routingFixture()
  let now = Date.parse('2026-07-15T00:00:00.000Z')
  let manifest = fixture.signed(fixture.wire)
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    manifestUrls: ['https://config.example.com/routing.json'],
    manifestStore: { load: async () => manifest, save: async () => {} },
    refreshIntervalMs: 1,
    now: () => new Date(now),
    fetchImpl: (async () => Response.json(manifest)) as typeof fetch,
  })
  const [oldSource] = await resolver.candidates()
  resolver.markHealthy(oldSource!)
  const response = Promise.withResolvers<string>()
  const oldRequest = response.promise.then((result) => {
    resolver.markHealthy(oldSource!)
    return result
  })

  manifest = fixture.signed(
    fixture.wire
      .replace('"revision":4', '"revision":5')
      .replace('primary.example.com', 'next.example.com')
  )
  now++
  const currentSources = ['https://next.example.com/api', fixture.options.embeddedBaseUrl]
  assert.deepEqual(await resolver.candidates(), currentSources)
  response.resolve('accepted')
  assert.equal(await oldRequest, 'accepted')
  assert.equal(resolver.currentBaseUrl(), currentSources[0])
  assert.deepEqual(await resolver.candidates(), currentSources)

  resolver.markHealthy(fixture.options.embeddedBaseUrl)
  resolver.markHealthy('https://unlisted.example.com/api')
  assert.equal(resolver.currentBaseUrl(), fixture.options.embeddedBaseUrl)
  assert.deepEqual(await resolver.candidates(), [...currentSources].reverse())
})

void test('an explicit Cloud override remains the only admitted source', async () => {
  const fixture = routingFixture()
  const overrideBaseUrl = 'https://override.example.com/api'
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    overrideBaseUrl,
    manifestStore: {
      load: async () => assert.fail('An explicit override does not load routing manifests.'),
      save: async () => {},
    },
  })
  resolver.markHealthy(fixture.options.embeddedBaseUrl)
  resolver.markHealthy(overrideBaseUrl)
  resolver.markHealthy('https://unlisted.example.com/api')
  assert.equal(resolver.currentBaseUrl(), overrideBaseUrl)
  assert.deepEqual(await resolver.candidates(), [overrideBaseUrl])
})

for (const date of ['2026-07-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z']) {
  void test(`rejects correctly signed routing manifests with an invalid timestamp: ${date}`, async () => {
    const fixture = routingFixture()
    const resolver = createCloudEndpointResolver({
      ...fixture.options,
      manifestStore: {
        load: async () => fixture.signed(fixture.wire.replace(date, 'invalid')),
        save: async () => {},
      },
    })
    assert.deepEqual(await resolver.candidates(), [fixture.options.embeddedBaseUrl])
  })
}

void test('a routing response stalled in its body is cancelled before trying the fallback', async () => {
  const fixture = routingFixture()
  let aborted = false
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    manifestUrls: ['https://config.example.com/routing.json'],
    manifestStore: { load: async () => fixture.signed(fixture.wire), save: async () => {} },
    fetchImpl: (async (_input, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init!.signal!.addEventListener(
              'abort',
              () => {
                aborted = true
                controller.error(init!.signal!.reason)
              },
              { once: true }
            )
          },
        })
      )) as typeof fetch,
  })
  assert.deepEqual(await resolver.candidates(), [
    'https://primary.example.com/api',
    fixture.options.embeddedBaseUrl,
  ])
  assert.equal(aborted, true)
})

void test('unavailable routing endpoints release unread response bodies', async () => {
  const fixture = routingFixture()
  let cancelled = 0
  const resolver = createCloudEndpointResolver({
    ...fixture.options,
    manifestUrls: ['https://config.example.com/routing.json'],
    manifestStore: { load: async () => fixture.signed(fixture.wire), save: async () => {} },
    fetchImpl: (async () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled++
          },
        }),
        { status: 503 }
      )) as typeof fetch,
  })
  assert.deepEqual(await resolver.candidates(), [
    'https://primary.example.com/api',
    fixture.options.embeddedBaseUrl,
  ])
  assert.equal(cancelled, 1)
})
