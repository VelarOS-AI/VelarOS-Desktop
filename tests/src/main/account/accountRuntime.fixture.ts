import { generateKeyPairSync, sign } from 'node:crypto'

import type {
  CloudAccountRuntimeResponse,
  CloudAccountSnapshot,
  CloudPasswordSession,
} from '@velaros/ipc'

import {
  canonicalizeOfflineAccountLease,
  digestCloudAccountSnapshot,
} from '@main/domain/rules/AccountOffline'
const keys = generateKeyPairSync('ed25519')
export const AccountTestDeviceId = '11111111-1111-4111-8111-111111111111'
/** 返回当前 runtime 合同的真实签名租约，测试保留身份与摘要核验。 */
export function accountRuntime(
  snapshot: CloudAccountSnapshot,
  session: CloudPasswordSession,
  deviceId = AccountTestDeviceId
): CloudAccountRuntimeResponse {
  const now = new Date().toISOString()
  const payload: CloudAccountRuntimeResponse['offlineLease']['payload'] = {
    schemaVersion: 1,
    leaseId: `lease-${session.account.id}`,
    authorityId: 'velaros-account-v1',
    dataSourceId: deviceId,
    deploymentId: 'cn-primary',
    accountId: session.account.id,
    sessionFamilyId: session.sessionFamilyId,
    deviceId,
    accountSnapshotDigest: digestCloudAccountSnapshot(snapshot),
    issuedAt: now,
    revalidateAfterActiveSeconds: 60,
    maxOfflineActiveSeconds: 300,
    hardExpiresAt: '2099-01-01T00:00:00.000Z',
  }
  return {
    snapshot,
    offlineLease: {
      payload,
      attestation: {
        algorithm: 'ed25519',
        keyId: 'account-test',
        publicKeySpki: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        signature: sign(
          null,
          Buffer.from(canonicalizeOfflineAccountLease(payload)),
          keys.privateKey
        ).toString('base64url'),
      },
    },
  }
}
