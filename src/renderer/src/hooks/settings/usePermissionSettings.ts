import { useEffect, useMemo, useState } from 'react'
import { Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import type { MicrophonePermissionStatus } from '@velaros/ipc'
import {
  type ScreenRecordingPermissionStatus,
  type SystemNotificationPermissionStatus,
} from '@velaros/ipc'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'
import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  collectRegisteredSystemPermissionIds,
  type RegisteredSystemPermissionId,
} from './systemPermissionRegistry'
import { useShellModOverview } from '@/features/shell/contributions/useShellContributions'
import { rendererIpc } from '@/ipc'

import {
  readNotificationPermission,
  requestSystemNotificationPermission,
} from './notificationPermission'

const log = Log.tag('permission-settings')

interface SystemPermissionItem {
  id: RegisteredSystemPermissionId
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
 * 权限设置页负责系统权限（麦克风 / 屏幕录制 / 辅助功能 / 通知）的申请与状态展示。
 * 执行确认策略、系统通知开关和调试能力位于「偏好」中的高级运行时分类。
 */
export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const modOverview = useShellModOverview()
  const plugins = useAppResourcePluginAvailabilitySnapshot()
  const {
    advancedRuntime: { setConfig: setAdvancedRuntimeConfig },
  } = useAppConfig()

  const [screenRecordingStatus, setScreenRecordingStatus] =
    useState<ScreenRecordingPermissionStatus>('unknown')
  const [microphoneStatus, setMicrophoneStatus] = useState<MicrophonePermissionStatus>('unknown')
  const [accessibilityGranted, setAccessibilityGranted] = useState(false)
  const [notificationStatus, setNotificationStatus] = useState<SystemNotificationPermissionStatus>(
    readNotificationPermission
  )

  const refreshSystemPermissions = useMemoizedFn(async (): Promise<void> => {
    setNotificationStatus(readNotificationPermission())
    try {
      const [microphone, screen, accessibility] = await Promise.all([
        rendererIpc.settings.getMicrophonePermissionStatus(),
        rendererIpc.settings.getScreenRecordingPermissionStatus(),
        rendererIpc.settings.getAccessibilityPermissionStatus(),
      ])
      setMicrophoneStatus(Result.unwrap(microphone))
      setScreenRecordingStatus(Result.unwrap(screen))
      setAccessibilityGranted(Result.unwrap(accessibility))
    } catch (error) {
      log.warn('读取系统权限状态失败', { error: String(error) })
    }
  })

  // 挂载时读取一次；回到窗口（多半是刚从系统设置授权回来）再刷一次。
  useEffect(() => {
    void refreshSystemPermissions()
    const onFocus = (): void => {
      void refreshSystemPermissions()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshSystemPermissions])

  const handleRequestScreenRecording = useMemoizedFn(async (): Promise<void> => {
    try {
      setScreenRecordingStatus(
        Result.unwrap(await rendererIpc.settings.requestScreenRecordingPermission())
      )
    } catch (error) {
      log.warn('发起屏幕录制授权失败', { error: String(error) })
    }
  })

  const handleRequestMicrophone = useMemoizedFn(async (): Promise<void> => {
    try {
      setMicrophoneStatus(Result.unwrap(await rendererIpc.settings.requestMicrophonePermission()))
    } catch (error) {
      log.warn('发起麦克风授权失败', { error: String(error) })
    }
  })

  const handleRequestAccessibility = useMemoizedFn(async (): Promise<void> => {
    try {
      setAccessibilityGranted(
        Result.unwrap(await rendererIpc.settings.requestAccessibilityPermission())
      )
    } catch (error) {
      log.warn('发起辅助功能授权失败', { error: String(error) })
    }
  })

  const handleRequestNotification = useMemoizedFn(async (): Promise<void> => {
    const status = await requestSystemNotificationPermission()
    setNotificationStatus(status)
    // 回写配置：主进程按该状态门控是否真正发系统通知。
    void setAdvancedRuntimeConfig({ systemNotificationsPermissionStatus: status })
  })

  const registeredPermissions = useMemo(
    () =>
      collectRegisteredSystemPermissionIds({
        modOverview,
        pluginPermissions: plugins.registeredSystemPermissions,
      }),
    [modOverview, plugins.registeredSystemPermissions]
  )

  return {
    title: t('settings.permissionSystemGroupTitle'),
    description: t('settings.permissionSystemGroupDescription'),
    items: ([
      {
        id: 'microphone',
        title: t('settings.permissionMicrophoneTitle'),
        description: t('settings.permissionMicrophoneHint'),
        granted: microphoneStatus === 'granted',
        statusLabel:
          microphoneStatus === 'granted'
            ? t('settings.permissionSystemGranted')
            : t('settings.permissionSystemNotGranted'),
        actionLabel: t('settings.permissionSystemRequestAction'),
        onRequest: () => {
          void handleRequestMicrophone()
        },
      },
      {
        id: 'screenRecording',
        title: t('settings.permissionScreenRecordingTitle'),
        description: t('settings.permissionScreenRecordingHint'),
        granted: screenRecordingStatus === 'granted',
        statusLabel:
          screenRecordingStatus === 'granted'
            ? t('settings.permissionSystemGranted')
            : t('settings.permissionSystemNotGranted'),
        actionLabel: t('settings.permissionSystemRequestAction'),
        onRequest: () => {
          void handleRequestScreenRecording()
        },
      },
      {
        id: 'accessibility',
        title: t('settings.permissionAccessibilityTitle'),
        description: t('settings.permissionAccessibilityHint'),
        granted: accessibilityGranted,
        statusLabel: accessibilityGranted
          ? t('settings.permissionSystemGranted')
          : t('settings.permissionSystemNotGranted'),
        actionLabel: t('settings.permissionSystemRequestAction'),
        onRequest: () => {
          void handleRequestAccessibility()
        },
      },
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
    ] satisfies SystemPermissionItem[]).filter((item) => registeredPermissions.has(item.id)),
  }
}
