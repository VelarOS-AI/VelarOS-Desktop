import { memo, type ReactElement, type RefObject } from 'react'
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import type { ChatProviderId } from '@shared/types'
import { Button, Input, Select, type SelectOption } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'
import { StyleUtils } from '@utils/style/style.utils'
import { ModelSelectionControl, type ModelSelectionOption } from './ModelSelectionControl'
import styles from '@/styles/components/business/model/ModelProviderConfigCard.module.css'

export interface ModelProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message?: string | null
}

export interface ModelProviderConfigCardCopy {
  providerLabel: string
  providerHint: string
  apiKeyLabel: string
  modelLabel: string
  modelHint: string
  validationValidLabel: string
  validationInvalidLabel: string
}

export interface ModelProviderConfigCardControl {
  provider: {
    value: ChatProviderId
    options: SelectOption<ChatProviderId>[]
    onChange: (provider: ChatProviderId) => void
  }
  apiKey: {
    value: string
    hint: string
    disabled?: boolean
    validationState?: ModelProviderValidationState
    actionLabel: string
    actionDisabled: boolean
    onChange: (value: string) => void
    onBlur: () => void
    onValidate: () => void
  }
  model: {
    value: string
    options: ModelSelectionOption[]
    invalid: boolean
    onChange: (model: string) => void
  }
}

export interface ModelProviderConfigCardProps {
  cardRef?: RefObject<HTMLDivElement | null>
  className?: string
  copy: ModelProviderConfigCardCopy
  control: ModelProviderConfigCardControl
}

function ModelProviderConfigCardImpl({
  cardRef,
  className,
  copy,
  control,
}: ModelProviderConfigCardProps): ReactElement {
  const { provider, apiKey, model } = control
  const isApiKeyInvalid = apiKey.validationState?.status === 'invalid'
  const apiKeyValidationStatus = apiKey.validationState?.status
  const shouldShowApiKeyStatusIcon =
    apiKeyValidationStatus === 'valid' || apiKeyValidationStatus === 'invalid'

  return (
    <SettingsCard
      ref={cardRef}
      data-business-model-provider-config-card
      className={StyleUtils.cx(styles.root, className)}
    >
      <SettingsRow title={copy.providerLabel} description={copy.providerHint}>
        <Select
          className={styles.selectControl}
          size="sm"
          value={provider.value}
          options={provider.options}
          onChange={provider.onChange}
        />
      </SettingsRow>

      <SettingsRow title={copy.apiKeyLabel} description={apiKey.hint}>
        <div className={styles.apiKeyRow}>
          <div
            className={StyleUtils.cx(
              styles.apiKeyInputWrap,
              shouldShowApiKeyStatusIcon && styles.apiKeyInputWrapWithIcon
            )}
          >
            {apiKeyValidationStatus === 'valid' && (
              <CheckCircleIcon
                className={StyleUtils.cx(styles.apiKeyStateIcon, styles.apiKeyStateSuccess)}
                size={17}
                weight="fill"
                aria-label={copy.validationValidLabel}
              />
            )}
            {apiKeyValidationStatus === 'invalid' && (
              <XCircleIcon
                className={StyleUtils.cx(styles.apiKeyStateIcon, styles.apiKeyStateError)}
                size={17}
                weight="fill"
                aria-label={copy.validationInvalidLabel}
              />
            )}
            <Input
              className={StyleUtils.cx(
                styles.apiKeyInput,
                isApiKeyInvalid && styles.controlInvalid
              )}
              size="sm"
              type="password"
              placeholder={copy.apiKeyLabel}
              value={apiKey.value}
              disabled={apiKey.disabled || apiKey.validationState?.status === 'valid'}
              onChange={(event) => {
                apiKey.onChange(event.target.value)
              }}
              onBlur={apiKey.onBlur}
            />
          </div>
          <Button
            size="sm"
            variant={apiKey.validationState?.status === 'valid' ? 'outline' : 'secondary'}
            disabled={apiKey.actionDisabled}
            onClick={apiKey.onValidate}
          >
            {apiKey.actionLabel}
          </Button>
        </div>
      </SettingsRow>

      <SettingsRow
        title={copy.modelLabel}
        description={copy.modelHint}
        className={styles.multiControlRow}
      >
        <ModelSelectionControl
          className={StyleUtils.cx(styles.selectControl, model.invalid && styles.controlInvalid)}
          size="sm"
          label={copy.modelLabel}
          value={model.value || undefined}
          options={model.options}
          onChange={model.onChange}
        />
      </SettingsRow>
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
