import { createHash } from 'node:crypto'

import type { CloudPasswordSession } from '@velaros/ipc'

import { isNull, isPlainObject, isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type {
  CloudAccountLocalState,
  CloudOfflineRuntimeCache,
  SharedCloudAccountRegistry,
} from '../types/AccountTypes'

/** 对机器身份做产品命名空间哈希，形成稳定的设备 UUID。 */
export function deriveCloudDeviceId(machineId: Nullable<string>): Nullable<string> {
  if (!machineId) return null
  const bytes = createHash('sha256')
    .update(`velaros-device-identity:${machineId.toLowerCase()}`)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 校验持久化会话的基础字段。 */
function isCloudPasswordSession(value: unknown): value is CloudPasswordSession {
  if (!isPlainObject(value)) return false
  const account = value.account
  if (!isPlainObject(account)) return false
  return (
    isString(account.id) &&
    isString(account.displayName) &&
    isString(account.email) &&
    isString(value.accessToken) &&
    isString(value.accessExpiresAt) &&
    isString(value.refreshToken) &&
    isString(value.refreshExpiresAt)
  )
}

/** 校验设备 UUID 的格式。 */
function isCloudDeviceId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

/** 解析当前设备的凭据状态；错误版本由存储入口处理。 */
export function readCloudAccountState(value: unknown): Nullable<CloudAccountLocalState> {
  if (!isPlainObject(value)) return null
  if (value.schemaVersion !== 3) return null
  if (!isString(value.deviceId) || !isCloudDeviceId(value.deviceId)) {
    throw new AppError('SECURITY', 'VelarOS 设备身份文件无效。')
  }
  return {
    schemaVersion: 3,
    deviceId: value.deviceId.trim().toLowerCase(),
    session: isCloudPasswordSession(value.session) ? value.session : null,
    offlineRuntime: isOfflineRuntime(value.offlineRuntime) ? value.offlineRuntime : null,
    productAnalyticsLastAttemptAt:
      isString(value.productAnalyticsLastAttemptAt) &&
      Number.isFinite(Date.parse(value.productAnalyticsLastAttemptAt))
        ? new Date(value.productAnalyticsLastAttemptAt).toISOString()
        : null,
  }
}

/** 校验离线授权缓存的存储结构，实际签名由使用入口校验。 */
function isOfflineRuntime(value: unknown): value is CloudOfflineRuntimeCache {
  if (!isPlainObject(value)) return false
  if (!isPlainObject(value.snapshot) || !isPlainObject(value.offlineLease)) return false
  const trustedLeaseKey = value.trustedLeaseKey
  return (
    Number.isSafeInteger(value.consumedActiveSeconds) &&
    (value.consumedActiveSeconds as number) >= 0 &&
    isPlainObject(trustedLeaseKey) &&
    isString(trustedLeaseKey.keyId) &&
    isString(trustedLeaseKey.publicKeySpki) &&
    isString(value.cachedAt) &&
    isString(value.endpoint)
  )
}

/** 解析同机共享账号池，字典只包含状态文件中的自有键。 */
export function parseSharedCloudAccountRegistry(value: unknown): SharedCloudAccountRegistry {
  if (!isPlainObject(value) || value.schemaVersion !== 1 || !isString(value.deviceId)) {
    throw new AppError('SECURITY', 'VelarOS 共享账号状态格式无效。')
  }
  const sessions: Record<string, CloudPasswordSession> = Object.create(null)
  if (isPlainObject(value.sessions)) {
    for (const [accountId, session] of Object.entries(value.sessions)) {
      if (
        isCloudPasswordSession(session) &&
        isString(session.sessionFamilyId) &&
        session.account.id === accountId
      )
        sessions[accountId] = session
    }
  }
  const productBindings: Record<string, Nullable<string>> = Object.create(null)
  if (isPlainObject(value.productBindings)) {
    for (const [productId, accountId] of Object.entries(value.productBindings)) {
      if (isNull(accountId) || isString(accountId)) productBindings[productId] = accountId
    }
  }
  return {
    schemaVersion: 1,
    deviceId: value.deviceId,
    sessions,
    productBindings,
    lastUsedAccountId:
      isString(value.lastUsedAccountId) && sessions[value.lastUsedAccountId]
        ? value.lastUsedAccountId
        : null,
    updatedAt: isString(value.updatedAt) ? value.updatedAt : new Date(0).toISOString(),
  }
}
