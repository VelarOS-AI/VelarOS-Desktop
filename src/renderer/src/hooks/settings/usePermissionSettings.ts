import type { PermissionConfirmationMode } from '@velaros/core/types'

import type { PermissionToggleItem } from '@components/business/system'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

interface PermissionConfirmationModeOption {
  value: PermissionConfirmationMode
  label: string
}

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
    },
    {
      value: 'ask-every-time',
      label: t('settings.permissionConfirmationModeAskEveryTimeLabel'),
    },
  ]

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
