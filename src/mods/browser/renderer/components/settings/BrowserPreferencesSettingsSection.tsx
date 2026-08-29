import type {
  BrowserAutomationMode,
  BrowserSearchEngineId,
} from '@velaros-ai/browser/core/contracts'
import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'
import { useMemo } from 'react'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

interface BrowserSelectControl<T extends string> {
  value: T
  options: Array<SelectOption<T>>
  onChange: (value: T) => void
}

export function BrowserPreferencesSettingsSection(): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const { config, setConfig } = useAppConfig().browser

  const automationModeOptions = useMemo<Array<SelectOption<BrowserAutomationMode>>>(
    () => [
      {
        value: 'webview',
        label: t('settings.browserAutomationModeWebviewLabel'),
      },
      {
        value: 'external',
        label: t('settings.browserAutomationModeExternalLabel'),
      },
    ],
    [t]
  )
  const searchEngineOptions = useMemo<Array<SelectOption<BrowserSearchEngineId>>>(
    () => [
      { value: 'google', label: t('settings.browserSearchEngineGoogleLabel') },
      { value: 'bing', label: t('settings.browserSearchEngineBingLabel') },
    ],
    [t]
  )

  const automationMode: BrowserSelectControl<BrowserAutomationMode> = {
    value: config.automationMode,
    options: automationModeOptions,
    onChange: (value) => {
      void setConfig({ automationMode: value })
    },
  }
  const searchEngine: BrowserSelectControl<BrowserSearchEngineId> = {
    value: config.searchEngine,
    options: searchEngineOptions,
    onChange: (value) => {
      void setConfig({ searchEngine: value })
    },
  }

  return (
    <SettingsSection title={t('settings.browserPreferencesTitle')}>
      <SettingsCard>
        <SettingsRow
          title={t('settings.browserAutomationModeLabel')}
          description={t('settings.browserAutomationModeHint')}
        >
          <Select
            size="sm"
            value={automationMode.value}
            options={automationMode.options}
            onChange={automationMode.onChange}
          />
        </SettingsRow>

        {automationMode.value === 'webview' && (
          <SettingsRow
            title={t('settings.browserSearchEngineLabel')}
            description={t('settings.browserSearchEngineHint')}
          >
            <Select
              size="sm"
              value={searchEngine.value}
              options={searchEngine.options}
              onChange={searchEngine.onChange}
            />
          </SettingsRow>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
