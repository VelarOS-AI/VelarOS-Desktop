import { memo, type ReactElement, type RefObject } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { ModelApiKeyField } from '@/components/business/model/ModelApiKeyField'

interface ModelProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message?: LooseOptional<string>
}

interface ModelProviderConfigCardCopy {
  providerLabel: string
  providerHint: string
  apiKeyLabel: string
  baseUrlLabel: string
  baseUrlHint: string
  validationValidLabel: string
  validationInvalidLabel: string
}

export interface ModelProviderConfigCardControl {
  managedByCloud?: boolean
  provider: {
    value: Nullable<ChatProviderId>
    disabled?: boolean
    options: Array<SelectOption<ChatProviderId>>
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
  baseURL: {
    value: string
    visible: boolean
    disabled?: boolean
    onChange: (value: string) => void
    onBlur: () => void
  }
}

interface ModelProviderConfigCardProps {
  cardRef?: RefObject<Nullable<HTMLDivElement>>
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
  const { provider, apiKey, baseURL } = control
  const validationStatus = apiKey.validationState?.status
  const isApiKeyValid = validationStatus === 'valid'
  const showValidationStatus = isApiKeyValid || validationStatus === 'invalid'
  return (
    <SettingsCard
      ref={cardRef}
      data-business-model-provider-config-card
      className={StyleUtils.cn('velar-settings-card-overflow-visible', className)}
    >
      <SettingsRow title={copy.providerLabel} description={copy.providerHint} control="md">
        <Select
          size="sm"
          value={provider.value}
          disabled={provider.disabled}
          options={provider.options}
          onChange={provider.onChange}
        />
      </SettingsRow>

      {!control.managedByCloud && (
        <>
          <SettingsRow title={copy.apiKeyLabel} description={apiKey.hint} control="md">
            <ModelApiKeyField
              label={copy.apiKeyLabel}
              value={apiKey.value}
              disabled={apiKey.disabled}
              onChange={apiKey.onChange}
              onBlur={apiKey.onBlur}
              status={
                showValidationStatus
                  ? {
                      isValid: isApiKeyValid,
                      label: isApiKeyValid
                        ? copy.validationValidLabel
                        : copy.validationInvalidLabel,
                    }
                  : undefined
              }
              action={{
                label: apiKey.actionLabel,
                disabled: apiKey.actionDisabled,
                variant: isApiKeyValid ? 'outline' : 'secondary',
                onClick: apiKey.onValidate,
              }}
            />
          </SettingsRow>

          {baseURL.visible && (
            // 与同卡其它行同档：整卡一个宽度，左右边缘才齐。URL 在 264px 下差最后几个字符，
            // 比「为了它把整列撑到 420px」划算——聚焦后可滚动读全。
            <SettingsRow title={copy.baseUrlLabel} description={copy.baseUrlHint} control="md">
              <Input
                size="sm"
                value={baseURL.value}
                disabled={baseURL.disabled}
                placeholder={copy.baseUrlLabel}
                onChange={(event) => baseURL.onChange(event.target.value)}
                onBlur={baseURL.onBlur}
              />
            </SettingsRow>
          )}
        </>
      )}
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
