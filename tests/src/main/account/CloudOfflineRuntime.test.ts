import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, test } from 'node:test'

import { type CloudAccountRuntimeResponse, type CloudAccountSnapshot } from '@velaros/ipc'

import {
  acceptOnlineAccountRuntime,
  canonicalizeOfflineAccountLease,
  digestCloudAccountSnapshot,
  resolveOfflineAccountSnapshot,
} from '../../../../src/main/domain/rules/AccountOffline'
import { resolveCloudFeatureAccess } from '../../../../src/renderer/src/runtime/account/cloudAccountModel'

const DeviceId = '11111111-1111-4111-8111-111111111111'

const Snapshot: CloudAccountSnapshot = {
  account: {
    id: 'account-1',
    displayName: 'Velar User',
    email: 'user@velaros.cn',
    initials: 'VU',
    membershipLevel: 'ultra',
  },
  features: {
    experimentalFeatures: true,
  },
  managedModels: [
    {
      enabled: true,
      access: 'admin-authorized',
      providerId: 'velar-dev',
      displayName: 'Velar Dev',
      managed: true,
      protocol: 'openai-chat-completions',
      endpointPath: '/v1/velar-dev',
      defaultModel: 'velar-dev/Z3B0LTUuNg',
      models: [
        {
          id: 'velar-dev/Z3B0LTUuNg',
          label: 'GPT-5.6',
          status: 'available',
        },
      ],
    },
  ],
  updatedAt: '2026-07-14T00:00:00.000Z',
}

function createRuntime(
  sessionFamilyId = 'family-1',
  deviceId = DeviceId,
  snapshot = Snapshot
): CloudAccountRuntimeResponse {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const payload = {
    schemaVersion: 1 as const,
    leaseId: 'lease-1',
    authorityId: 'velaros-account-v1' as const,
    dataSourceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: 'cn-primary',
    accountId: snapshot.account.id,
    sessionFamilyId,
    deviceId,
    accountSnapshotDigest: digestCloudAccountSnapshot(snapshot),
    issuedAt: '2026-07-14T00:00:00.000Z',
    revalidateAfterActiveSeconds: 60,
    maxOfflineActiveSeconds: 300,
    hardExpiresAt: '2026-07-28T00:00:00.000Z',
  }
  return {
    snapshot,
    offlineLease: {
      payload,
      attestation: {
        algorithm: 'ed25519',
        keyId: 'test-key',
        publicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        signature: sign(
          null,
          Buffer.from(canonicalizeOfflineAccountLease(payload), 'utf8'),
          privateKey
        ).toString('base64url'),
      },
    },
  }
}

void describe('Cloud offline account runtime', () => {
  void test('a signed snapshot feature decision remains authoritative for the UI after offline recovery', () => {
    const snapshot = {
      ...Snapshot,
      features: { ...Snapshot.features, experimentalFeatures: false },
    }
    const cache = acceptOnlineAccountRuntime(
      createRuntime('family-1', DeviceId, snapshot),
      'https://8.152.209.233/api',
      null,
      new Date('2026-07-14T00:00:01.000Z')
    )
    const offline = resolveOfflineAccountSnapshot(
      cache,
      DeviceId,
      new Date('2026-07-15T00:00:00.000Z')
    )
    assert.equal(offline.account.membershipLevel, 'ultra')
    assert.equal(offline.features.experimentalFeatures, false)
    assert.equal(
      resolveCloudFeatureAccess({ status: 'ready', snapshot: offline, isPreview: false })
        .experimentalFeatures,
      false
    )
  })

  void test('accepts a signed online lease and exposes the cached snapshot during an outage', () => {
    const cache = acceptOnlineAccountRuntime(
      createRuntime(),
      'https://8.152.209.233/api',
      null,
      new Date('2026-07-14T00:00:01.000Z')
    )
    const offline = resolveOfflineAccountSnapshot(
      { ...cache, consumedActiveSeconds: 90 },
      DeviceId,
      new Date('2026-07-15T00:00:00.000Z')
    )
    assert.equal(offline.runtime?.connection, 'offline-grace')
    assert.deepEqual(offline.managedModels, [])
    assert.equal(offline.runtime?.offlineActiveSecondsRemaining, 210)
    assert.equal(offline.runtime?.revalidationRecommended, true)
  })

  void test('rejects a tampered cached account snapshot', () => {
    const cache = acceptOnlineAccountRuntime(
      createRuntime(),
      'https://8.152.209.233/api',
      null,
      new Date('2026-07-14T00:00:01.000Z')
    )
    assert.throws(() =>
      resolveOfflineAccountSnapshot(
        {
          ...cache,
          snapshot: {
            ...cache.snapshot,
            features: { ...cache.snapshot.features, experimentalFeatures: false },
          },
        },
        DeviceId
      )
    )
  })

  void test('stops using the lease after active-use or wall-clock expiry', () => {
    const cache = acceptOnlineAccountRuntime(
      createRuntime(),
      'https://8.152.209.233/api',
      null,
      new Date('2026-07-14T00:00:01.000Z')
    )
    assert.throws(() =>
      resolveOfflineAccountSnapshot({ ...cache, consumedActiveSeconds: 300 }, DeviceId)
    )
    assert.throws(() =>
      resolveOfflineAccountSnapshot(cache, DeviceId, new Date('2026-07-28T00:00:00.000Z'))
    )
  })

  void test('rejects an offline lease issued for another login session', () => {
    assert.throws(() =>
      acceptOnlineAccountRuntime(
        createRuntime('family-2'),
        'https://8.152.209.233/api',
        null,
        new Date('2026-07-14T00:00:01.000Z'),
        undefined,
        'family-1'
      )
    )
  })

  void test('rejects a signed offline lease copied from another device', () => {
    const cache = acceptOnlineAccountRuntime(
      createRuntime(),
      'https://8.152.209.233/api',
      null,
      new Date('2026-07-14T00:00:01.000Z'),
      undefined,
      'family-1',
      DeviceId
    )
    assert.throws(() =>
      resolveOfflineAccountSnapshot(cache, '22222222-2222-4222-8222-222222222222')
    )
    assert.throws(() =>
      acceptOnlineAccountRuntime(
        createRuntime('family-1', '22222222-2222-4222-8222-222222222222'),
        'https://8.152.209.233/api',
        null,
        new Date('2026-07-14T00:00:01.000Z'),
        undefined,
        'family-1',
        DeviceId
      )
    )
  })
})
