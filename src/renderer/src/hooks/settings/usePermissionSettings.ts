import { useEffect, useState } from 'react'
import { type SystemNotificationPermissionStatus } from '@velaros/ipc'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@/hooks/generic'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

import {
  readNotificationPermission,
  requestSystemNotificationPermission,
} from './notificationPermission'

interface SystemPermissionItem {
  id: 'notification'
  title: string
  description: string
  granted: boolean
  statusLabel: string
  actionLabel: string
  onRequest: () => void
}

interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: SystemPermissionItem[]
}

/**
 * 权限设置页负责系统通知权限的申请与状态展示。
 * 执行确认策略、系统通知开关和调试能力位于「偏好」中的高级运行时分类。
 */
export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const {
    advancedRuntime: { setConfig: setAdvancedRuntimeConfig },
  } = useAppConfig()

  const [notificationStatus, setNotificationStatus] = useState<SystemNotificationPermissionStatus>(
    readNotificationPermission
  )

  // 回到窗口（多半是刚从系统设置授权回来）时重读一次。
  useEffect(() => {
    const onFocus = (): void => {
      setNotificationStatus(readNotificationPermission())
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const handleRequestNotification = useMemoizedFn(async (): Promise<void> => {
    const status = await requestSystemNotificationPermission()
    setNotificationStatus(status)
    // 回写配置：主进程按该状态门控是否真正发系统通知。
    void setAdvancedRuntimeConfig({ systemNotificationsPermissionStatus: status })
  })

  return {
    title: t('settings.permissionSystemGroupTitle'),
    description: t('settings.permissionSystemGroupDescription'),
    items: [
      {
        id: 'notification',
        title: t('settings.systemNotificationsPermissionLabel'),
        description: t('settings.systemNotificationsPermissionHint'),
        granted: notificationStatus === 'granted',
        statusLabel:
          notificationStatus === 'granted'
            ? t('settings.permissionSystemGranted')
            : t('settings.permissionSystemNotGranted'),
        actionLabel: t('settings.permissionSystemRequestAction'),
        onRequest: () => {
          void handleRequestNotification()
        },
      },
    ],
  }
}
