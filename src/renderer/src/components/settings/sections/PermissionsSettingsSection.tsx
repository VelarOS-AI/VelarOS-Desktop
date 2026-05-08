import type { ReactElement } from 'react'
import { PermissionToggleCard } from '@/components/business/system'
import { SettingsSection } from '@/components/ui'
import { usePermissionSettings } from '@/hooks/settings/permissions/usePermissionSettings'

export function PermissionsSettingsSection(): ReactElement {
  const permissions = usePermissionSettings()

  return (
    <SettingsSection title={permissions.title} description={permissions.description}>
      <PermissionToggleCard items={permissions.items} />
    </SettingsSection>
  )
}
