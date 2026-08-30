import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, test } from 'node:test'

import {
  canonicalizeCloudRoutingManifest,
  CloudEndpointResolver,
  type CloudRoutingManifestPayload,
  type CloudRoutingManifestStore,
  type SignedCloudRoutingManifest,
} from '../../../../../src/main/account/CloudEndpointResolver'

void describe('CloudEndpointResolver', () => {
  void test('accepts a signed market manifest and orders an extensible origin list', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    let cachedManifest: unknown = null
    const manifestStore: CloudRoutingManifestStore = {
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
    const resolver = new CloudEndpointResolver({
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
    const resolver = new CloudEndpointResolver({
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
