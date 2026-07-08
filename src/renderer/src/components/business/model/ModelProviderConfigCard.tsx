import {
  type ChangeEvent,
  type FocusEvent,
  memo,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  CaretDownIcon,
  CheckCircleIcon,
  DownloadSimpleIcon,
  UploadSimpleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'

import type { ChatProviderId } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/model/ModelProviderConfigCard.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ModelProviderConfigCardModelOption {
  value: string
  label: string
}

export interface ModelProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message?: LooseOptional<string>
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
    options: ModelProviderConfigCardModelOption[]
    disabled?: boolean
    loading: boolean
    onOpen: () => void
    onChange: (value: string) => void
    onCommit: (value?: string) => void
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
  const { provider, apiKey, baseURL, adapter } = control
  const fileInputRef = useRef<HTMLInputElement>(null)
  const modelInputWrapRef = useRef<HTMLDivElement>(null)
  const modelMenuOpenRef = useRef(false)
  const fileInputId = useId()
  const modelListboxId = useId()
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const isApiKeyInvalid = apiKey.validationState?.status === 'invalid'
  const apiKeyValidationStatus = apiKey.validationState?.status
  const shouldShowApiKeyStatusIcon =
    apiKeyValidationStatus === 'valid' || apiKeyValidationStatus === 'invalid'
  const shouldShowModelMenu =
    !control.model.disabled &&
    modelMenuOpen &&
    (control.model.loading || !control.model.options.isEmpty)
  const closeModelMenu = useCallback((): void => {
    modelMenuOpenRef.current = false
    setModelMenuOpen(false)
  }, [])
  const openModelMenu = useCallback((): void => {
    if (control.model.disabled) return

    if (!modelMenuOpenRef.current) {
      control.model.onOpen()
    }
    modelMenuOpenRef.current = true
    setModelMenuOpen(true)
  }, [control.model])
  const handleModelInputBlur = useCallback(
    (event: FocusEvent<HTMLInputElement>): void => {
      const relatedTarget = event.relatedTarget
      if (relatedTarget instanceof Node && modelInputWrapRef.current?.contains(relatedTarget))
        return

      closeModelMenu()
      control.model.onCommit(event.currentTarget.value)
    },
    [closeModelMenu, control.model]
  )
  const handleModelOptionSelect = useCallback(
    (value: string): void => {
      control.model.onChange(value)
      control.model.onCommit(value)
      closeModelMenu()
    },
    [closeModelMenu, control.model]
  )
  useEffect(() => {
    if (control.model.disabled) closeModelMenu()
  }, [closeModelMenu, control.model.disabled])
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
      className={StyleUtils.cn(cx('root'), 'velar-settings-card-overflow-visible', className)}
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
        <div className={cx('apiKeyRow', shouldShowApiKeyStatusIcon && 'apiKeyRowWithStatus')}>
          <div className={cx('apiKeyInputWrap')}>
            <Input
              className={cx('apiKeyInput', isApiKeyInvalid && 'controlInvalid')}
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
          {apiKeyValidationStatus === 'valid' && (
            <span
              className={cx('apiKeyStatusOverlay', 'apiKeyStateSuccess')}
              role="img"
              aria-label={copy.validationValidLabel}
            >
              <CheckCircleIcon
                className={cx('apiKeyStateIcon')}
                size={17}
                weight="fill"
                aria-hidden="true"
              />
            </span>
          )}
          {apiKeyValidationStatus === 'invalid' && (
            <span
              className={cx('apiKeyStatusOverlay', 'apiKeyStateError')}
              role="img"
              aria-label={copy.validationInvalidLabel}
            >
              <XCircleIcon
                className={cx('apiKeyStateIcon')}
                size={17}
                weight="fill"
                aria-hidden="true"
              />
            </span>
          )}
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

      <SettingsRow title={copy.modelLabel} description={copy.modelHint}>
        <div ref={modelInputWrapRef} className={styles.modelInputWrap}>
          <Input
            className={styles.modelSelectInput}
            size="sm"
            value={control.model.value}
            placeholder={copy.modelLabel}
            disabled={control.model.disabled}
            role="combobox"
            aria-label={copy.modelLabel}
            aria-busy={control.model.loading}
            aria-controls={modelListboxId}
            aria-expanded={!control.model.disabled && modelMenuOpen}
            aria-haspopup="listbox"
            aria-autocomplete="list"
            data-state={!control.model.disabled && modelMenuOpen ? 'open' : 'closed'}
            onFocus={() => openModelMenu()}
            onClick={() => openModelMenu()}
            onChange={(event) => {
              openModelMenu()
              control.model.onChange(event.target.value)
            }}
            onBlur={handleModelInputBlur}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                openModelMenu()
                return
              }

              if (event.key === 'Escape') {
                closeModelMenu()
                event.currentTarget.blur()
                return
              }

              if (event.key !== 'Enter') return

              control.model.onCommit(event.currentTarget.value)
              closeModelMenu()
              event.currentTarget.blur()
            }}
          />
          <CaretDownIcon className={styles.modelInputCaret} size={16} aria-hidden="true" />
          {shouldShowModelMenu && (
            <div
              id={modelListboxId}
              className={styles.modelInputMenu}
              role="listbox"
              aria-label={copy.modelLabel}
            >
              <div className={styles.modelInputMenuInner}>
                {control.model.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={styles.modelInputOption}
                    role="option"
                    aria-selected={option.value === control.model.value}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleModelOptionSelect(option.value)}
                  >
                    <span className={styles.modelInputOptionLabel}>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </SettingsRow>
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
