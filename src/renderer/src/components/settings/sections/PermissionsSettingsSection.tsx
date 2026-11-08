import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { usePermissionSettings } from '@/hooks/settings/usePermissionSettings'

/**
 * 已授权是**状态**，不是动作。
 *
 * 此前它是一个 disabled 的 ghost 按钮，长得像一个点不动的按钮——用户看不出「已授权」和
 * 「发起授权」是两类东西，只觉得那颗按钮坏了。现在授权态出状态标记，未授权态才出按钮。
 */
export function PermissionsSettingsSection(): ReactElement {
  const permissions = usePermissionSettings()

  return (
    <SettingsSection title={permissions.title} description={permissions.description}>
      <AppConfigStatus status={permissions.configStatus} />
      <SettingsCard>
        {permissions.items.map((item) => (
          <SettingsRow key={item.id} title={item.title} description={item.description}>
            {item.granted || !item.canRequest ? (
              <SettingsStatus tone={item.granted ? 'success' : 'info'}>
                {item.granted ? item.statusLabel : item.actionLabel}
              </SettingsStatus>
            ) : (
              <Button size="sm" variant="default" disabled={item.busy} onClick={item.onRequest}>
                {item.actionLabel}
              </Button>
            )}
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
