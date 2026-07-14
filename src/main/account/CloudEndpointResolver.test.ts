import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  canonicalizeCloudRoutingManifest,
  CloudEndpointResolver,
  type CloudRoutingManifestPayload,
  type SignedCloudRoutingManifest,
} from './CloudEndpointResolver'

void describe('CloudEndpointResolver', () => {
  void test('accepts a signed market manifest and orders an extensible origin list', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-routing-'))
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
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
      cachePath: join(directory, 'routing.json'),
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
    await rm(directory, { recursive: true, force: true })
  })
})
