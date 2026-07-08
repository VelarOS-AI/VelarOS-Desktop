import type {
  PermissionConfirmationMode,
  SystemNotificationPermissionStatus,
} from '@velaros/core/types'
import { Result } from '@velaros/core/result'

import type { PermissionToggleItem } from '@components/business/system'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

interface PermissionConfirmationModeOption {
  value: PermissionConfirmationMode
  label: string
  tone?: 'danger'
}

const log = Log.tag('permission-settings')

export interface UsePermissionSettingsReturn {
  title: string
  description: string
  permissionConfirmationMode: {
    title: string
    description: string
    value: PermissionConfirmationMode
    options: PermissionConfirmationModeOption[]
    onChange: (permissionConfirmationMode: PermissionConfirmationMode) => void
  }
  items: PermissionToggleItem[]
}

export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()
  const {
    advancedRuntime: { config: advancedRuntime, setConfig: setAdvancedRuntimeConfig },
  } = useSystemConfig()
  const permissionConfirmationModeOptions: PermissionConfirmationModeOption[] = [
    {
      value: 'standard-open',
      label: t('settings.permissionConfirmationModeStandardOpenLabel'),
    },
    {
      value: 'never-ask',
      label: t('settings.permissionConfirmationModeNeverAskLabel'),
      tone: 'danger',
    },
  ]
  const handleSystemNotificationsChange = useMemoizedFn(async (checked: boolean): Promise<void> => {
    if (!checked) {
      void setAdvancedRuntimeConfig({ systemNotificationsEnabled: false })
      return
    }

    const permissionStatus = await requestSystemNotificationPermission()
    void setAdvancedRuntimeConfig({
      systemNotificationsEnabled: permissionStatus === 'granted',
      systemNotificationsPermissionStatus: permissionStatus,
    })
  })

  return {
    title: t('settings.tabPermissions'),
    description: t('settings.permissionSectionDescription'),
    permissionConfirmationMode: {
      title: t('settings.permissionConfirmationModeLabel'),
      description: t('settings.permissionConfirmationModeHint'),
      value: advancedRuntime.permissionConfirmationMode,
      options: permissionConfirmationModeOptions,
      onChange: (permissionConfirmationMode) => {
        void setAdvancedRuntimeConfig({ permissionConfirmationMode })
      },
    },
    items: [
      {
        id: 'systemNotifications',
        title: t('settings.systemNotificationsEnabledLabel'),
        description: t('settings.systemNotificationsEnabledHint'),
        checked: advancedRuntime.systemNotificationsEnabled,
        onChange: (checked) => {
          void handleSystemNotificationsChange(checked)
        },
      },
      {
        id: 'debugFeatures',
        title: t('settings.debugFeaturesLabel'),
        description: t('settings.debugFeaturesHint'),
        checked: debugFeaturesEnabled,
        onChange: (checked) => {
          void setDebugFeaturesEnabled(checked)
        },
      },
    ],
  }
}

async function requestSystemNotificationPermission(): Promise<SystemNotificationPermissionStatus> {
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
