import { createHash, createPublicKey, verify } from 'node:crypto'

import type { CloudAccountRuntimeResponse } from '@velaros/ipc'
import type { CloudAccountSnapshot, CloudSignedOfflineAccountLease } from '@velaros/ipc'

import { stableStringify } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { CloudOfflineRuntimeCache } from '../types/AccountTypes'

/** 按离线授权的既有字段投影生成签名字节。 */
export function canonicalizeOfflineAccountLease(
  payload: CloudSignedOfflineAccountLease['payload']
): string {
  return stableStringify(payload, { omitKeys: ['runtime'], rejectCircular: true })
}

/** 计算账号快照摘要，运行连接状态由当前设备单独维护。 */
export function digestCloudAccountSnapshot(snapshot: CloudAccountSnapshot): string {
  return createHash('sha256')
    .update(stableStringify(snapshot, { omitKeys: ['runtime'], rejectCircular: true }), 'utf8')
    .digest('base64url')
}

/** 校验设备租约的结构、账户摘要和固定公钥签名。 */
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

/** 核验在线回复并形成新的离线授权缓存。 */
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

/** 按当前时间和已消费额度生成离线可用快照。 */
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
