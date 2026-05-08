import type { PermissionToggleItem } from '@/components/business/system'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: PermissionToggleItem[]
}

export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useI18n()
  const { permissions, setPermission } = useSystemConfig()
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()

  return {
    title: t('settings.tabPermissions'),
    description: t('settings.permissionSectionDescription'),
    items: [
      {
        id: 'allowFullAccess',
        title: t('settings.permissionFullAccessLabel'),
        description: t('settings.permissionFullAccessHint'),
        checked: permissions.allowFullAccess,
        onChange: (checked) => {
          void setPermission('allowFullAccess', checked)
        },
      },
      {
        id: 'allowShellEnvironmentRefresh',
        title: t('settings.permissionShellRefreshLabel'),
        description: t('settings.permissionShellRefreshHint'),
        checked: permissions.allowShellEnvironmentRefresh,
        onChange: (checked) => {
          void setPermission('allowShellEnvironmentRefresh', checked)
        },
      },
      {
        id: 'allowBackgroundCommandStart',
        title: t('settings.permissionBackgroundCommandLabel'),
        description: t('settings.permissionBackgroundCommandHint'),
        checked: permissions.allowBackgroundCommandStart,
        onChange: (checked) => {
          void setPermission('allowBackgroundCommandStart', checked)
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
