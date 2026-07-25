import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { usePermissionSettings } from '@hooks/settings/usePermissionSettings'

export function PermissionsSettingsSection(): ReactElement {
  const permissions = usePermissionSettings()

  return (
    <SettingsSection title={permissions.title} description={permissions.description}>
      <SettingsCard>
        {permissions.items.map((item) => (
          <SettingsRow key={item.id} title={item.title} description={item.description}>
            <Button
              size="sm"
              variant={item.granted ? 'ghost' : 'default'}
              disabled={item.granted}
              onClick={item.onRequest}
            >
              {item.granted ? item.statusLabel : item.actionLabel}
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
