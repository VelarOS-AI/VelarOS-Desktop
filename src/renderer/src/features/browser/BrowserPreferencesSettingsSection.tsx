import { useMemo } from 'react'
import type { ReactElement } from 'react'

import type { BrowserSearchEngineId } from '@velaros-ai/capabilities/browser/contracts'
import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

/** 浏览器搜索偏好。 */
export function BrowserPreferencesSettingsSection(): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const browser = useAppConfig().browser
  const { config, setConfig } = browser

  const searchEngineOptions = useMemo<Array<SelectOption<BrowserSearchEngineId>>>(
    () => [
      { value: 'google', label: t('settings.browserSearchEngineGoogleLabel') },
      { value: 'bing', label: t('settings.browserSearchEngineBingLabel') },
    ],
    [t]
  )

  return (
    <SettingsSection title={t('settings.browserPreferencesTitle')}>
      <AppConfigStatus status={browser} />
      <SettingsCard>
        <SettingsRow
          title={t('settings.browserSearchEngineLabel')}
          description={t('settings.browserSearchEngineHint')}
        >
          <Select
            size="sm"
            value={config?.searchEngine ?? null}
            disabled={!browser.isReady || browser.isSaving}
            options={searchEngineOptions}
            onChange={(value) => {
              void setConfig({ searchEngine: value })
            }}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
