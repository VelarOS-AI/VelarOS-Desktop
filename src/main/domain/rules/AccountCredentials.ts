import { isPlainObject, isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { CloudAccountLocalState, CloudOfflineRuntimeCache } from '../types/AccountTypes'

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
    offlineRuntime: isOfflineRuntime(value.offlineRuntime) ? value.offlineRuntime : null,
    ...(isString(value.analyticsId) && isCloudDeviceId(value.analyticsId)
      ? { analyticsId: value.analyticsId }
      : {}),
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
