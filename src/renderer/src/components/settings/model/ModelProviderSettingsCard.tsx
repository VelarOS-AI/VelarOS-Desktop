import type { ReactElement, RefObject } from 'react'
import type { ChatProviderId } from '@shared/types'
import { Button, Input, Select, SettingsCard, SettingsRow, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/SettingsPage.module.css'
import type { ProviderValidationState } from '@/hooks/settings/useModelSettings'

export interface ModelProviderSettingsCardControl {
  provider: {
    value: ChatProviderId
    options: Array<{ value: ChatProviderId; label: string; description?: string }>
    onChange: (provider: ChatProviderId) => void
  }
  apiKey: {
    value: string
    hint: string
    disabled?: boolean
    validationState?: ProviderValidationState
    actionLabel: string
    actionDisabled: boolean
    onChange: (value: string) => void
    onBlur: () => void
    onValidate: () => void
  }
  model: {
    value: string
    options: Array<{ value: string; label: string }>
    invalid: boolean
    onChange: (model: string) => void
  }
}

interface ModelProviderSettingsCardProps {
  cardRef?: RefObject<HTMLDivElement | null>
  control: ModelProviderSettingsCardControl
}

export function ModelProviderSettingsCard({
  cardRef,
  control,
}: ModelProviderSettingsCardProps): ReactElement {
  const { t } = useI18n()
  const { provider, apiKey, model } = control
  const isApiKeyInvalid = apiKey.validationState?.status === 'invalid'

  return (
    <SettingsCard ref={cardRef}>
      <SettingsRow title={t('settings.providerLabel')} description={t('settings.providerHint')}>
        <Select
          className={styles.selectControl}
          size="sm"
          value={provider.value}
          options={provider.options}
          onChange={provider.onChange}
        />
      </SettingsRow>

      <SettingsRow title={t('settings.apiKeyLabel')} description={apiKey.hint}>
        <Stack gap="xs">
          <div className={styles.apiKeyRow}>
            <Input
              className={[styles.apiKeyInput, isApiKeyInvalid ? styles.controlInvalid : '']
                .filter(Boolean)
                .join(' ')}
              size="sm"
              type="password"
              placeholder={t('settings.apiKeyLabel')}
              value={apiKey.value}
              disabled={apiKey.disabled || apiKey.validationState?.status === 'valid'}
              onChange={(event) => {
                apiKey.onChange(event.target.value)
              }}
              onBlur={apiKey.onBlur}
            />
            <Button
              size="sm"
              variant={apiKey.validationState?.status === 'valid' ? 'outline' : 'secondary'}
              disabled={apiKey.actionDisabled}
              onClick={apiKey.onValidate}
            >
              {apiKey.actionLabel}
            </Button>
          </div>
          {apiKey.validationState?.status === 'invalid' && !!apiKey.validationState.message && (
            <p className={styles.fieldError}>{apiKey.validationState.message}</p>
          )}
        </Stack>
      </SettingsRow>

      <SettingsRow
        title={t('settings.modelLabel')}
        description={t('settings.modelHint')}
        className={styles.multiControlRow}
      >
        <Select
          className={[styles.selectControl, model.invalid ? styles.controlInvalid : '']
            .filter(Boolean)
            .join(' ')}
          size="sm"
          value={model.value || undefined}
          options={model.options}
          placeholder={t('settings.modelLabel')}
          onChange={model.onChange}
        />
      </SettingsRow>
    </SettingsCard>
  )
}
