import type { AppError } from '@velaros/core/error'

export const CloudSeatOccupiedErrorCode = 'DESKTOP_OFFLINE_SEAT_OCCUPIED'

/** 登录撞座位时可供抢占确认 UI 展示的占用设备信息。 */
export interface CloudSeatConflictInfo {
  readonly deviceName: Nullable<string>
  readonly platform: Nullable<string>
  readonly lastSeenAt: Nullable<string>
  readonly serverMessage: string
}

function readOptionalString(record: Record<string, unknown>, key: string): Nullable<string> {
  const value = record[key]
  return isString(value) && value.trim() ? value.trim() : null
}

export function resolveCloudSeatConflict(error: AppError): Nullable<CloudSeatConflictInfo> {
  if (error.code !== CloudSeatOccupiedErrorCode) return null
  const occupiedBy = isObject(error.context.occupiedBy)
    ? (error.context.occupiedBy as Record<string, unknown>)
    : {}
  return {
    deviceName: readOptionalString(occupiedBy, 'deviceName'),
    platform: readOptionalString(occupiedBy, 'platform'),
    lastSeenAt: readOptionalString(occupiedBy, 'lastSeenAt'),
    serverMessage: error.message,
  }
}
