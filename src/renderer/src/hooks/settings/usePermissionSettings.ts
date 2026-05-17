import { useCallback, useState } from 'react'

import type { PermissionToggleItem } from '@components/business/system'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

interface UsePermissionSettingsReturn {
  title: string
  description: string
  items: PermissionToggleItem[]
}

export function usePermissionSettings(): UsePermissionSettingsReturn {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { memory: memoryConfig, permission } = useSystemConfig()
  const { permissions, setPermission } = permission
  const { config: memory, setConfig: setMemoryConfig } = memoryConfig
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()
  const [memoryPolicySaving, setMemoryPolicySaving] = useState(false)

  const { completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const setAutoMemoryEnabled = useCallback(
    (enabled: boolean): void => {
      const generation = start()
      setMemoryPolicySaving(true)

      void setMemoryConfig({ autoMemoryEnabled: enabled })
        .then((result) => {
          if (!isActive(generation)) {
            return
          }

          if (!result.ok) {
            messageLatest.current.error({ title: result.error.message })
            return
          }

          messageLatest.current.success({
            title: tLatest.current(
              enabled ? 'memory.autoMemoryEnabledSuccess' : 'memory.autoMemoryDisabledSuccess'
            ),
          })
        })
        .catch((error: unknown) => {
          if (!isActive(generation)) {
            return
          }

          messageLatest.current.error({
            title: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(() => {
          completeIfActive(generation, () => setMemoryPolicySaving(false))
        })
    },
    [completeIfActive, isActive, messageLatest, setMemoryConfig, start, tLatest]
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
