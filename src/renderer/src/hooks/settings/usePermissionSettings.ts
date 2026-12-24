import { useEffect, useRef, useState } from 'react'
import type { PluginPermissionId, PluginPermissionStatus } from '@velaros/ipc'
import { type SystemNotificationPermissionStatus } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { Result } from '@velaros-ai/velaros/core/result'

import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { useLocalizedFeatureCatalog } from '@/features/features/useLocalizedFeatureCatalog'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

import {
  readNotificationPermission,
  requestSystemNotificationPermission,
} from './notificationPermission'

interface SystemPermissionItem {
  id: 'notification' | PluginPermissionId
  title: string
  description: string
  granted: boolean
  canRequest: boolean
  busy?: boolean
  statusLabel: string
  actionLabel: string
  onRequest: () => void
}

interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: SystemPermissionItem[]
  configStatus: AppConfigDomainStatus
}

/**
 * 权限设置页负责通知、内置能力与启用插件的权限申请和状态展示。
 * 执行确认策略、系统通知开关和调试能力位于「偏好」中的高级运行时分类。
 */
export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t, locale, messageLatest } = useStableGlobalMessageTranslate()
  const { features } = useLocalizedFeatureCatalog()
  const namesById = new Map(features.map(({ id, text }) => [id, text.name]))
  const listFormat = new Intl.ListFormat(locale)
  const [capabilities, setCapabilities] = useState<readonly PluginPermissionStatus[]>([])
  const [busy, setBusy] = useState<PluginPermissionId>()
  const capabilitiesMounted = useRef(false)
  const {
    start: startCapabilitiesRead,
    isActive: isCapabilitiesReadActive,
    abandonInFlightRequests: abandonCapabilitiesReads,
  } = useMonotonicAsyncRequest()
  const advancedRuntime = useAppConfig().advancedRuntime

  const [notificationStatus, setNotificationStatus] = useState<SystemNotificationPermissionStatus>(
    readNotificationPermission
  )

  const refreshCapabilities = useMemoizedFn(async (): Promise<void> => {
    if (!capabilitiesMounted.current) return
    const generation = startCapabilitiesRead()
    try {
      const permissions = Result.unwrap(await rendererIpc.settings.listCapabilityPermissions())
      if (capabilitiesMounted.current && isCapabilitiesReadActive(generation))
        setCapabilities(permissions)
    } catch (error) {
      if (!capabilitiesMounted.current || !isCapabilitiesReadActive(generation)) return
      messageLatest.current.error({
        title: t('settings.permissionOperationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  })
  const requestCapability = useMemoizedFn(async (id: PluginPermissionId): Promise<void> => {
    setBusy(id)
    try {
      Result.unwrap(await rendererIpc.settings.requestCapabilityPermission(id))
      await refreshCapabilities()
    } catch (error) {
      messageLatest.current.error({
        title: t('settings.permissionOperationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    } finally {
      setBusy(undefined)
    }
  })

  // 回到窗口（多半是刚从系统设置授权回来）时重读一次。
  useEffect(() => {
    capabilitiesMounted.current = true
    const onFocus = (): void => {
      setNotificationStatus(readNotificationPermission())
      void refreshCapabilities()
    }
    void refreshCapabilities()
    const unsubscribe = featureCatalogStore.onChange(() => void refreshCapabilities())
    window.addEventListener('focus', onFocus)
    return () => {
      capabilitiesMounted.current = false
      abandonCapabilitiesReads()
      unsubscribe()
      window.removeEventListener('focus', onFocus)
    }
  }, [abandonCapabilitiesReads, refreshCapabilities])

  const handleRequestNotification = useMemoizedFn(async (): Promise<void> => {
    if (!advancedRuntime.isReady) return
    const status = await requestSystemNotificationPermission()
    setNotificationStatus(status)
    // 回写配置：主进程按该状态门控是否真正发系统通知。
    await advancedRuntime.setConfig({ systemNotificationsPermissionStatus: status })
  })

  return {
    title: t('settings.permissionSystemGroupTitle'),
    description: t('settings.permissionSystemGroupDescription'),
    configStatus: advancedRuntime,
    items: [
      ...capabilities.map((permission) => ({
        id: permission.id,
        title: t(
          permission.id === 'screen-recording'
            ? 'settings.permissionScreenRecording'
            : 'settings.permissionAccessibility'
        ),
        description: t('settings.permissionCapabilityHint', {
          names: listFormat.format(permission.plugins.map((id) => namesById.get(id) ?? id)),
        }),
        granted: permission.status === 'granted',
        canRequest: permission.canRequest,
        busy: busy === permission.id,
        statusLabel: t(
          permission.status === 'granted'
            ? 'settings.permissionSystemGranted'
            : 'settings.permissionSystemNotGranted'
        ),
        actionLabel: t(
          permission.canRequest
            ? 'settings.permissionSystemRequestAction'
            : 'settings.permissionManual'
        ),
        onRequest: () => {
          void requestCapability(permission.id)
        },
      })),
      {
        id: 'notification',
        busy: !advancedRuntime.isReady,
        canRequest: true,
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
