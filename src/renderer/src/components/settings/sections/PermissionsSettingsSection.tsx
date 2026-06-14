import type { ReactElement } from 'react'

import { Select } from '@velaros/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui/product/layout/Settings'

import { PermissionToggleCard } from '@components/business/system'
import { usePermissionSettings } from '@hooks/settings/usePermissionSettings'

export function PermissionsSettingsSection(): ReactElement {
  const permissions = usePermissionSettings()

  return (
    <SettingsSection title={permissions.title} description={permissions.description}>
      <SettingsCard>
        <SettingsRow
          title={permissions.permissionConfirmationMode.title}
          description={permissions.permissionConfirmationMode.description}
        >
          <Select
            size="sm"
            value={permissions.permissionConfirmationMode.value}
            options={permissions.permissionConfirmationMode.options}
            onChange={permissions.permissionConfirmationMode.onChange}
          />
        </SettingsRow>
      </SettingsCard>
      <PermissionToggleCard items={permissions.items} />
    </SettingsSection>
  )
}
