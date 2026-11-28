import { type ReactElement, useState } from 'react'
import type { WebSearchProvider, WebSearchSettingsUpdate } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import { ModelApiKeyField } from '@/components/business/model/ModelApiKeyField'
import { ModelSettingsStatusBlock } from '@/components/business/model/ModelSettingsStatusBlock'
import { useWebSearchSettings } from '@/hooks/settings/model/useWebSearchSettings'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

export function WebSearchSettingsCard(): ReactElement {
  const { t, locale } = useI18n()
  const { settings, isSaving, error, clearError, update } = useWebSearchSettings()
  const [draftProvider, setDraftProvider] = useState<Nullable<WebSearchProvider>>(null)
  const [draftName, setDraftName] = useState<Nullable<string>>(null)
  const [draftEndpoint, setDraftEndpoint] = useState<Nullable<string>>(null)
  const [draftKey, setDraftKey] = useState('')
  const provider = draftProvider ?? settings?.provider ?? 'browser'
  const custom = settings?.custom
  const name = draftName ?? custom?.name ?? ''
  const endpoint = draftEndpoint ?? custom?.endpoint ?? ''
  const apiKey = draftKey.trim()
  const labels: Record<WebSearchProvider, string> = {
    browser: t('settings.webSearchBrowser'),
    tavily: 'Tavily',
    custom: custom?.name ?? t('settings.webSearchCustom'),
  }
  const canEdit = settings !== null && !isSaving
  const isCustom = provider === 'custom'
  const configured = isCustom ? Boolean(custom) : settings?.tavilyConfigured === true
  const sameEndpoint = endpoint.trim() === custom?.endpoint
  const hasEdits = Boolean(draftKey || (isCustom && (draftName !== null || draftEndpoint !== null)))
  const canSave = isCustom
    ? Boolean(name.trim() && endpoint.trim() && (apiKey || (configured && sameEndpoint)))
    : Boolean(apiKey)
  const showRemove = configured && !hasEdits
  const canActivate = !hasEdits && (provider === 'browser' || configured)
  const actionKey = isSaving
    ? 'settings.providerValidationCheckingAction'
    : showRemove
      ? 'settings.webSearchRemove'
      : 'settings.webSearchSave'
  const errorMessage = error
    ? readUserFacingErrorMessage(error)
      ? translateAppErrorMessage(locale, error)
      : t('settings.webSearchSettingsError')
    : null

  const resetDraft = (): void => {
    setDraftName(null)
    setDraftEndpoint(null)
    setDraftKey('')
  }
  const submit = (request: WebSearchSettingsUpdate): void => {
    void update(request).then((saved) => {
      if (saved) {
        resetDraft()
        setDraftProvider(null)
      }
    })
  }
  const submitKey = (): void => {
    if (provider === 'browser') return
    if (showRemove) submit({ action: 'remove', provider })
    else if (provider === 'custom') submit({ action: 'save', provider, name, endpoint, apiKey })
    else submit({ action: 'save', provider, apiKey })
  }

  return (
    <>
      <SettingsCard className={StyleUtils.cn('velar-settings-card-overflow-visible')}>
        <SettingsRow
          title={t('settings.webSearchProvider')}
          description={
            settings
              ? t('settings.webSearchActive', { provider: labels[settings.provider] })
              : undefined
          }
          control="md"
        >
          <Select
            id="web-search-provider"
            size="sm"
            value={provider}
            disabled={!canEdit}
            options={[
              { value: 'browser', label: labels.browser },
              { value: 'tavily', label: labels.tavily },
              { value: 'custom', label: labels.custom },
            ]}
            onChange={(value) => {
              resetDraft()
              setDraftProvider(value)
              clearError()
            }}
          />
        </SettingsRow>
        {isCustom && (
          <>
            <SettingsRow title={t('settings.webSearchName')} control="md">
              <Input
                aria-label={t('settings.webSearchName')}
                size="sm"
                value={name}
                disabled={!canEdit}
                maxLength={80}
                onChange={(event) => {
                  setDraftName(event.currentTarget.value)
                  clearError()
                }}
              />
            </SettingsRow>
            <SettingsRow
              title={t('settings.webSearchEndpoint')}
              description={t('settings.webSearchEndpointHint')}
              control="md"
            >
              <Input
                aria-label={t('settings.webSearchEndpoint')}
                size="sm"
                value={endpoint}
                disabled={!canEdit}
                maxLength={2048}
                onChange={(event) => {
                  setDraftEndpoint(event.currentTarget.value)
                  clearError()
                }}
              />
            </SettingsRow>
          </>
        )}
        {provider !== 'browser' && (
          <SettingsRow
            title={t('settings.apiKeyLabel')}
            description={isCustom ? t('settings.webSearchCustomKeyHint') : undefined}
            control="md"
          >
            <ModelApiKeyField
              label={t('settings.apiKeyLabel')}
              placeholder={configured ? t('settings.providerValidationVerified') : undefined}
              value={draftKey}
              disabled={!canEdit}
              maxLength={512}
              onChange={(value) => {
                setDraftKey(value)
                clearError()
              }}
              action={{
                label: t(actionKey),
                disabled: !canEdit || (!showRemove && !canSave),
                variant: showRemove ? 'outline' : 'secondary',
                onClick: submitKey,
              }}
            />
          </SettingsRow>
        )}
        {settings && settings.provider !== provider && canActivate && (
          <SettingsRow title={labels[provider]} control="md">
            <Button
              size="sm"
              variant="secondary"
              disabled={!canEdit}
              onClick={() => submit({ action: 'select', provider })}
            >
              {t('settings.webSearchActivate')}
            </Button>
          </SettingsRow>
        )}
      </SettingsCard>
      {errorMessage && <ModelSettingsStatusBlock errorMessage={errorMessage} />}
    </>
  )
}
