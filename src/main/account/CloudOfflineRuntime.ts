import { createHash, createPublicKey, verify } from 'node:crypto'

import { isArray, isPlainObject, isUndefined } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { CloudAccountRuntimeResponse } from '@velaros/ipc'
import { type CloudAccountSnapshot, type CloudSignedOfflineAccountLease } from '@velaros/ipc'

export interface CloudOfflineRuntimeCache {
  readonly snapshot: CloudAccountSnapshot
  readonly offlineLease: CloudSignedOfflineAccountLease
  readonly consumedActiveSeconds: number
  readonly trustedLeaseKey: {
    readonly keyId: string
    readonly publicKeySpki: string
  }
  readonly cachedAt: string
  readonly endpoint: string
}

function sortCanonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(sortCanonicalValue)
  if (isPlainObject(value)) {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => !isUndefined(record[key]) && key !== 'runtime')
        .sort()
        .map((key) => [key, sortCanonicalValue(record[key])])
    )
  }
  return value
}

export function canonicalizeOfflineAccountLease(
  payload: CloudSignedOfflineAccountLease['payload']
): string {
  return JSON.stringify(sortCanonicalValue(payload))
}

export function digestCloudAccountSnapshot(snapshot: CloudAccountSnapshot): string {
  return createHash('sha256')
    .update(JSON.stringify(sortCanonicalValue(snapshot)), 'utf8')
    .digest('base64url')
}

function verifyLease(
  snapshot: CloudAccountSnapshot,
  lease: CloudSignedOfflineAccountLease,
  trustedKey?: CloudOfflineRuntimeCache['trustedLeaseKey']
): void {
  const { payload, attestation } = lease
  if (
    payload.schemaVersion !== 1 ||
    payload.authorityId !== 'velaros-account-v1' ||
    !payload.leaseId ||
    !payload.dataSourceId ||
    !payload.deploymentId ||
    !payload.sessionFamilyId ||
    !payload.deviceId ||
    payload.accountId !== snapshot.account.id ||
    payload.accountSnapshotDigest !== digestCloudAccountSnapshot(snapshot) ||
    !Number.isSafeInteger(payload.revalidateAfterActiveSeconds) ||
    payload.revalidateAfterActiveSeconds <= 0 ||
    !Number.isSafeInteger(payload.maxOfflineActiveSeconds) ||
    payload.maxOfflineActiveSeconds < payload.revalidateAfterActiveSeconds ||
    !Number.isFinite(Date.parse(payload.issuedAt)) ||
    !Number.isFinite(Date.parse(payload.hardExpiresAt)) ||
    Date.parse(payload.hardExpiresAt) < Date.parse(payload.issuedAt) ||
    attestation.algorithm !== 'ed25519' ||
    !attestation.keyId ||
    !attestation.publicKeySpki ||
    !attestation.signature
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权内容无效。')
  }
  if (
    trustedKey &&
    (trustedKey.keyId !== attestation.keyId ||
      trustedKey.publicKeySpki !== attestation.publicKeySpki)
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权签名密钥发生未授权变更。')
  }
  let publicKey: ReturnType<typeof createPublicKey>
  try {
    publicKey = createPublicKey({
      key: Buffer.from(attestation.publicKeySpki, 'base64'),
      format: 'der',
      type: 'spki',
    })
  } catch (error) {
    throw new AppError('SECURITY', 'Cloud 离线授权公钥无效。', error)
  }
  const signature = Buffer.from(attestation.signature, 'base64url')
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    signature.byteLength !== 64 ||
    !verify(
      null,
      Buffer.from(canonicalizeOfflineAccountLease(payload), 'utf8'),
      publicKey,
      signature
    )
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权签名无效。')
  }
}

export function acceptOnlineAccountRuntime(
  response: CloudAccountRuntimeResponse,
  endpoint: string,
  previous: Nullable<CloudOfflineRuntimeCache>,
  now: Date = new Date(),
  expectedDataSourceId?: string,
  expectedSessionFamilyId?: string,
  expectedDeviceId?: string
): CloudOfflineRuntimeCache {
  verifyLease(response.snapshot, response.offlineLease, previous?.trustedLeaseKey)
  if (expectedDataSourceId && response.offlineLease.payload.dataSourceId !== expectedDataSourceId) {
    throw new AppError('SECURITY', 'Cloud 源站返回了错误的账户数据源身份。')
  }
  if (
    expectedSessionFamilyId &&
    response.offlineLease.payload.sessionFamilyId !== expectedSessionFamilyId
  ) {
    throw new AppError('SECURITY', 'Cloud 离线授权不属于当前登录会话。')
  }
  if (expectedDeviceId && response.offlineLease.payload.deviceId !== expectedDeviceId) {
    throw new AppError('SECURITY', 'Cloud 离线授权不属于当前设备。')
  }
  const issuedAt = Date.parse(response.offlineLease.payload.issuedAt)
  if (issuedAt > now.getTime() + 5 * 60_000) {
    throw new AppError('SECURITY', 'Cloud 离线授权签发时间无效。')
  }
  return {
    snapshot: response.snapshot,
    offlineLease: response.offlineLease,
    consumedActiveSeconds: 0,
    trustedLeaseKey: {
      keyId: response.offlineLease.attestation.keyId,
      publicKeySpki: response.offlineLease.attestation.publicKeySpki,
    },
    cachedAt: now.toISOString(),
    endpoint,
  }
}

export function resolveOfflineAccountSnapshot(
  cache: CloudOfflineRuntimeCache,
  expectedDeviceId: string,
  now: Date = new Date()
): CloudAccountSnapshot {
  verifyLease(cache.snapshot, cache.offlineLease, cache.trustedLeaseKey)
  const { payload } = cache.offlineLease
  if (payload.deviceId !== expectedDeviceId) {
    throw new AppError('SECURITY', '本机离线授权与当前设备身份不匹配。')
  }
  if (
    Date.parse(payload.hardExpiresAt) <= now.getTime() ||
    cache.consumedActiveSeconds >= payload.maxOfflineActiveSeconds
  ) {
    throw new AppError('UNAVAILABLE', '本机离线授权已用完，请联网重新验证账户。')
  }
  const remaining = Math.max(0, payload.maxOfflineActiveSeconds - cache.consumedActiveSeconds)
  return {
    account: cache.snapshot.account,
    features: cache.snapshot.features,
    updatedAt: cache.snapshot.updatedAt,
    // 托管模型必须实时验证账户授权和积分；签名 lease 只保留 Desktop 离线能力。
    managedModels: [],
    runtime: {
      connection: 'offline-grace',
      endpoint: cache.endpoint,
      leaseExpiresAt: payload.hardExpiresAt,
      offlineActiveSecondsRemaining: remaining,
      revalidationRecommended: cache.consumedActiveSeconds >= payload.revalidateAfterActiveSeconds,
    },
  }
}
