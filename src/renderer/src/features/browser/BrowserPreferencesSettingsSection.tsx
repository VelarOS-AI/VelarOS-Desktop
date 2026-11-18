import { useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import type { BrowserSearchEngineId } from '@velaros-ai/capabilities/browser/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import { Result } from '@velaros-ai/velaros/core/result'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

/** 浏览器搜索偏好。 */
export function BrowserPreferencesSettingsSection(): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const browser = useAppConfig().browser
  const { config, setConfig } = browser
  const [tavilyConfigured, setTavilyConfigured] = useState<Nullable<boolean>>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [tavilyError, setTavilyError] = useState(false)

  useEffect(() => {
    let active = true
    void rendererIpc.settings
      .getTavilyConfigured()
      .then(Result.unwrap)
      .then((configured) => {
        if (active) setTavilyConfigured(configured)
      })
      .catch(() => {
        if (active) setTavilyError(true)
      })
    return () => {
      active = false
    }
  }, [])

  const saveApiKey = (apiKey: string): void => {
    setSavingKey(true)
    setTavilyError(false)
    void rendererIpc.settings
      .setTavilyApiKey(apiKey)
      .then(Result.unwrap)
      .then((configured) => {
        setTavilyConfigured(configured)
        setApiKeyDraft('')
      })
      .catch(() => setTavilyError(true))
      .finally(() => setSavingKey(false))
  }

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
            disabled={!browser.isReady}
            options={searchEngineOptions}
            onChange={(value) => {
              void setConfig({ searchEngine: value })
            }}
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.tavilyApiKeyLabel')}
          description={t('settings.tavilyApiKeyHint')}
          control="block"
        >
          <Inline gap="xs" align="center" wrap="wrap">
            <Input
              type="password"
              size="sm"
              autoComplete="off"
              spellCheck={false}
              maxLength={512}
              aria-label={t('settings.tavilyApiKeyLabel')}
              placeholder={tavilyConfigured ? t('settings.tavilyApiKeyConfigured') : undefined}
              value={apiKeyDraft}
              disabled={tavilyConfigured === null || savingKey}
              onChange={(event) => setApiKeyDraft(event.currentTarget.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={tavilyConfigured === null || savingKey || !apiKeyDraft.trim()}
              onClick={() => saveApiKey(apiKeyDraft.trim())}
            >
              {t('common.save')}
            </Button>
            {tavilyConfigured && (
              <Button size="sm" variant="ghost" disabled={savingKey} onClick={() => saveApiKey('')}>
                {t('settings.tavilyApiKeyRemove')}
              </Button>
            )}
            {tavilyError && <span role="alert">{t('settings.tavilyApiKeyError')}</span>}
          </Inline>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
