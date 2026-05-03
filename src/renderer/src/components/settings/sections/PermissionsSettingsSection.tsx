import type { ReactElement } from 'react'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { SettingsCard, SettingsRow, SettingsSection, Switch } from '@/components/ui'
import { useI18n } from '@/i18n'

export function PermissionsSettingsSection(): ReactElement {
  const { t } = useI18n()
  const { permissions, setPermission } = useSystemConfig()
  const { debugFeaturesEnabled, setDebugFeaturesEnabled } = useRendererPreferences()

  return (
    <SettingsSection
      title={t('settings.tabPermissions')}
      description={t('settings.permissionSectionDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.permissionFullAccessLabel')}
          description={t('settings.permissionFullAccessHint')}
        >
          <Switch
            checked={permissions.allowFullAccess}
            size="sm"
            onCheckedChange={(checked) => {
              void setPermission('allowFullAccess', checked)
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.permissionShellRefreshLabel')}
          description={t('settings.permissionShellRefreshHint')}
        >
          <Switch
            checked={permissions.allowShellEnvironmentRefresh}
            size="sm"
            onCheckedChange={(checked) => {
              void setPermission('allowShellEnvironmentRefresh', checked)
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.permissionBackgroundCommandLabel')}
          description={t('settings.permissionBackgroundCommandHint')}
        >
          <Switch
            checked={permissions.allowBackgroundCommandStart}
            size="sm"
            onCheckedChange={(checked) => {
              void setPermission('allowBackgroundCommandStart', checked)
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.debugFeaturesLabel')}
          description={t('settings.debugFeaturesHint')}
        >
          <Switch
            checked={debugFeaturesEnabled}
            size="sm"
            onCheckedChange={(checked) => {
              void setDebugFeaturesEnabled(checked)
            }}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
