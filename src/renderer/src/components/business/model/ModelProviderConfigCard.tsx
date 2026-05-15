import {
  type ChangeEvent,
  memo,
  type ReactElement,
  type RefObject,
  useCallback,
  useId,
  useRef,
} from 'react'
import {
  CheckCircleIcon,
  DownloadSimpleIcon,
  UploadSimpleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'

import { Button, Input, Select, type SelectOption } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

import type { ChatProviderId } from '@shared/types'
import { StyleUtils } from '@utils/style/style.utils'

import type { ModelSelectionOption } from './ModelSelectionControl'

import styles from '@/styles/components/business/model/ModelProviderConfigCard.module.css'

export interface ModelProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message?: string | null
}

export interface ModelProviderConfigCardCopy {
  providerLabel: string
  providerHint: string
  apiKeyLabel: string
  baseUrlLabel: string
  baseUrlHint: string
  modelLabel: string
  modelHint: string
  adapterProviderIdLabel: string
  adapterProviderIdHint: string
  adapterFileLabel: string
  adapterFileHint: string
  adapterUploadLabel: string
  adapterDownloadTemplateLabel: string
  adapterFileMissingLabel: string
  validationValidLabel: string
  validationInvalidLabel: string
}

export interface ModelProviderConfigCardControl {
  provider: {
    value: ChatProviderId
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
    onChange: (value: string) => void
  }
  model: {
    value: string
    options: ModelSelectionOption[]
    invalid: boolean
    onChange: (model: string) => void
  }
  adapter?: {
    providerId: string
    filename: string
    onProviderIdChange: (value: string) => void
    onFileImport: (file: File) => void
    onDownloadTemplate: () => void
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
  const { provider, apiKey, baseURL, model, adapter } = control
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileInputId = useId()
  const modelListId = useId()
  const isApiKeyInvalid = apiKey.validationState?.status === 'invalid'
  const apiKeyValidationStatus = apiKey.validationState?.status
  const shouldShowApiKeyStatusIcon =
    apiKeyValidationStatus === 'valid' || apiKeyValidationStatus === 'invalid'
  const handleAdapterFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      const file = event.target.files?.[0]
      if (file && adapter) {
        adapter.onFileImport(file)
      }
      event.target.value = ''
    },
    [adapter]
  )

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

      {adapter && (
        <>
          <SettingsRow title={copy.adapterProviderIdLabel} description={copy.adapterProviderIdHint}>
            <Input
              className={styles.selectControl}
              size="sm"
              value={adapter.providerId}
              placeholder="my-provider"
              onChange={(event) => adapter.onProviderIdChange(event.target.value)}
            />
          </SettingsRow>

          <SettingsRow title={copy.adapterFileLabel} description={copy.adapterFileHint}>
            <div className={styles.adapterFileRow}>
              <input
                id={fileInputId}
                ref={fileInputRef}
                type="file"
                accept=".js,.cjs,text/javascript,application/javascript"
                className={styles.hiddenInput}
                aria-label={copy.adapterUploadLabel}
                onChange={handleAdapterFileChange}
              />
              <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                <UploadSimpleIcon size={16} />
                {copy.adapterUploadLabel}
              </Button>
              <Button variant="outline" size="sm" onClick={adapter.onDownloadTemplate}>
                <DownloadSimpleIcon size={16} />
                {copy.adapterDownloadTemplateLabel}
              </Button>
              <span className={styles.adapterFilename}>
                {adapter.filename || copy.adapterFileMissingLabel}
              </span>
            </div>
          </SettingsRow>
        </>
      )}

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

      {baseURL.visible && (
        <SettingsRow title={copy.baseUrlLabel} description={copy.baseUrlHint}>
          <Input
            className={styles.wideControl}
            size="sm"
            value={baseURL.value}
            placeholder={copy.baseUrlLabel}
            onChange={(event) => baseURL.onChange(event.target.value)}
          />
        </SettingsRow>
      )}

      <SettingsRow
        title={copy.modelLabel}
        description={copy.modelHint}
        className={styles.multiControlRow}
      >
        <Input
          className={StyleUtils.cx(styles.selectControl, model.invalid && styles.controlInvalid)}
          size="sm"
          value={model.value}
          list={modelListId}
          placeholder={copy.modelLabel}
          onChange={(event) => model.onChange(event.target.value)}
        />
        <datalist id={modelListId}>
          {model.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </datalist>
      </SettingsRow>
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
