import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useRemoteHostSettings } from '@hooks/settings/useRemoteHostSettings'
import { useI18n } from '@/i18n'

/** Remote Host 是 Desktop 原生连接面；这里只配置连接，不参与 Mod 安装或启停。 */
export function RemoteHostSettingsSection(): ReactElement {
  const { t } = useI18n()
  const remoteHost = useRemoteHostSettings()

  return (
    <SettingsSection
      title={t('settings.remoteHostTitle')}
      description={t('settings.remoteHostDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.remoteHostEnabledLabel')}
          description={t('settings.remoteHostEnabledHint')}
        >
          <Switch
            size="sm"
            checked={remoteHost.enabled}
            disabled={remoteHost.enableDisabled}
            onCheckedChange={remoteHost.setEnabled}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.remoteHostLabelLabel')}
          description={t('settings.remoteHostLabelHint')}
          control="md"
        >
          <Input
            size="sm"
            value={remoteHost.label}
            placeholder={t('settings.remoteHostLabelPlaceholder')}
            onChange={(event) => remoteHost.setLabel(event.target.value)}
            onBlur={remoteHost.saveLabel}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.remoteHostUrlLabel')}
          description={t('settings.remoteHostUrlHint')}
          control="md"
        >
          <Input
            size="sm"
            value={remoteHost.url}
            placeholder={t('settings.remoteHostUrlPlaceholder')}
            onChange={(event) => remoteHost.setUrl(event.target.value)}
            onBlur={remoteHost.saveUrl}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.remoteHostPairingCodeLabel')}
          description={t('settings.remoteHostPairingCodeHint')}
          control="md"
        >
          <Input
            size="sm"
            value={remoteHost.pairingCode}
            placeholder={t('settings.remoteHostPairingCodePlaceholder')}
            onChange={(event) => remoteHost.setPairingCode(event.target.value)}
            onBlur={remoteHost.savePairingCode}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
