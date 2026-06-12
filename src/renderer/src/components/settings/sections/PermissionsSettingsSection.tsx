import type { ReactElement } from 'react'

import { SettingsSection } from '@velaros/ui/product/layout/Settings'

import { PermissionToggleCard } from '@components/business/system'
import { usePermissionSettings } from '@hooks/settings/usePermissionSettings'

export function PermissionsSettingsSection(): ReactElement {
  const permissions = usePermissionSettings()

  return (
    <SettingsSection title={permissions.title} description={permissions.description}>
      <PermissionToggleCard items={permissions.items} />
    </SettingsSection>
  )
}
