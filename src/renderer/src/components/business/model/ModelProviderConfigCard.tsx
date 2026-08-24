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
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { TextSelect } from '@velaros-ai/ui/primitives/forms/TextSelect'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import styles from '@/styles/components/business/model/ModelProviderConfigCard.module.css'

const cx = StyleUtils.bindCx(styles)

interface ModelProviderConfigCardModelOption {
  value: string
  label: string
  description?: string
  meta?: string
  help?: string
  disabled?: boolean
}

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
  managedByCloud?: boolean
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
  const { provider, apiKey, baseURL, adapter } = control
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileInputId = useId()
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
      className={StyleUtils.cn(cx('root'), 'velar-settings-card-overflow-visible', className)}
    >
      <SettingsRow title={copy.providerLabel} description={copy.providerHint} control="md">
        <Select
          size="sm"
          value={provider.value}
          options={provider.options}
          onChange={provider.onChange}
        />
      </SettingsRow>

      {control.managedByCloud && (
        <SettingsRow title={copy.modelLabel} description={copy.modelHint} control="md">
          <Select
            size="sm"
            value={control.model.value}
            options={control.model.options}
            disabled={control.model.disabled}
            onChange={control.model.onChange}
          />
        </SettingsRow>
      )}

      {!control.managedByCloud && (
        <>
          {adapter && (
            <>
              <SettingsRow
                title={copy.adapterProviderIdLabel}
                description={copy.adapterProviderIdHint}
                control="md"
              >
                <Input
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

          <SettingsRow title={copy.apiKeyLabel} description={apiKey.hint} control="md">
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
            // 与同卡其它行同档：整卡一个宽度，左右边缘才齐。URL 在 264px 下差最后几个字符，
            // 比「为了它把整列撑到 420px」划算——聚焦后可滚动读全。
            <SettingsRow title={copy.baseUrlLabel} description={copy.baseUrlHint} control="md">
              <Input
                size="sm"
                value={baseURL.value}
                placeholder={copy.baseUrlLabel}
                onChange={(event) => baseURL.onChange(event.target.value)}
              />
            </SettingsRow>
          )}

          <SettingsRow title={copy.modelLabel} description={copy.modelHint} control="md">
            <TextSelect
              label={copy.modelLabel}
              value={control.model.value}
              options={control.model.options}
              disabled={control.model.disabled}
              loading={control.model.loading}
              onOpen={control.model.onOpen}
              onChange={control.model.onChange}
              onCommit={control.model.onCommit}
            />
          </SettingsRow>
        </>
      )}
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
