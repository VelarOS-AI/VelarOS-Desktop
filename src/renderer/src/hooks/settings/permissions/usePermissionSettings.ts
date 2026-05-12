import { useCallback, useState } from 'react'
import type { PermissionToggleItem } from '@/components/business/system'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: PermissionToggleItem[]
}

export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const { permissions, setPermission, memory, setMemoryConfig } = useSystemConfig()
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()
  const [memoryPolicySaving, setMemoryPolicySaving] = useState(false)

  const setAutoMemoryEnabled = useCallback(
    (enabled: boolean): void => {
      setMemoryPolicySaving(true)
      void setMemoryConfig({ autoMemoryEnabled: enabled })
        .then((result) => {
          setMemoryPolicySaving(false)
          if (!result.ok) {
            message.error({ title: result.error.message })
            return
          }

          message.success({
            title: t(
              enabled ? 'memory.autoMemoryEnabledSuccess' : 'memory.autoMemoryDisabledSuccess'
            ),
          })
        })
        .catch((error: unknown) => {
          setMemoryPolicySaving(false)
          message.error({
            title: error instanceof Error ? error.message : String(error),
          })
        })
    },
    [setMemoryConfig, message, t]
  )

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
        id: 'autoMemory',
        title: t('memory.autoMemoryLabel'),
        description: t('memory.autoMemoryHint'),
        checked: memory.autoMemoryEnabled,
        disabled: memoryPolicySaving,
        onChange: setAutoMemoryEnabled,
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
