import type { PermissionToggleItem } from '@components/business/system'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

export interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: PermissionToggleItem[]
}

export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()

  return {
    title: t('settings.tabPermissions'),
    description: t('settings.permissionSectionDescription'),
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
