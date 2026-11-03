import type { SystemNotificationPermissionStatus } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

const log = Log.tag('notification-permission')

function normalizeSystemNotificationPermissionStatus(
  value: unknown
): SystemNotificationPermissionStatus {
  switch (value) {
    case 'granted':
    case 'denied':
      return value
    default:
      return 'unknown'
  }
}

/** 读取当前系统通知权限（渲染层 Notification API 反映 OS 授权态）。 */
export function readNotificationPermission(): SystemNotificationPermissionStatus {
  const NotificationApi = globalThis.Notification
  if (!NotificationApi) return 'unknown'
  return normalizeSystemNotificationPermissionStatus(NotificationApi.permission)
}

async function requestRendererSystemNotificationPermission(): Promise<SystemNotificationPermissionStatus> {
  const NotificationApi = globalThis.Notification
  if (!NotificationApi?.requestPermission) return 'unknown'

  const currentPermission = normalizeSystemNotificationPermissionStatus(NotificationApi.permission)
  if (currentPermission !== 'unknown') return currentPermission

  try {
    return normalizeSystemNotificationPermissionStatus(await NotificationApi.requestPermission())
  } catch (error) {
    log.warn('系统通知 renderer 授权请求失败', { error: String(error) })
    return 'denied'
  }
}

/** 发起系统通知授权：先走 renderer Notification API，未授权时打开系统通知设置面板。 */
export async function requestSystemNotificationPermission(): Promise<SystemNotificationPermissionStatus> {
  const permissionStatus = await requestRendererSystemNotificationPermission()
  if (permissionStatus === 'granted') return 'granted'

  try {
    const openedStatus = Result.unwrap(
      await rendererIpc.settings.requestSystemNotificationPermission()
    )
    return openedStatus === 'granted' ? 'granted' : permissionStatus
  } catch (error) {
    log.warn('系统通知授权请求失败', { error: String(error) })
    return permissionStatus === 'unknown' ? 'denied' : permissionStatus
  }
}
