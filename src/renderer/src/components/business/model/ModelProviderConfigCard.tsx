import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { memo, type ReactElement, type RefObject, useState } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { ModelApiKeyField } from '@/components/business/model/ModelApiKeyField'
import styles from '@/styles/components/business/model/ModelProviderConfigCard.module.css'

const cx = StyleUtils.bindCx(styles)

interface ModelProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message?: LooseOptional<string>
}

interface ModelProviderConfigCardCopy {
  providerLabel: string
  providerHint: string
  revealFileLabel: string
  apiKeyLabel: string
  baseUrlLabel: string
  baseUrlHint: string
  validationValidLabel: string
  validationInvalidLabel: string
}

export interface ModelProviderConfigCardControl {
  connection?: {
    name: { value: string; update: (value: string) => void; handleBlur: () => void }
    nameLabel: string
    listLabel: string
    rows: { id: ChatProviderId; label: string; address: string }[]
    selected: ChatProviderId
    select: (id: ChatProviderId) => void
    addLabel: string
    removeLabel: string
    add: () => void
    remove: (id: ChatProviderId) => void
  }
  revealFile: () => void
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
  const { provider, apiKey, baseURL, connection } = control
  const validationStatus = apiKey.validationState?.status
  const isApiKeyValid = validationStatus === 'valid'
  const showValidationStatus = isApiKeyValid || validationStatus === 'invalid'
  const [collapsed, setCollapsed] = useState<Nullable<ChatProviderId>>(null)
  const keyField = (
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
              label: isApiKeyValid ? copy.validationValidLabel : copy.validationInvalidLabel,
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
  )
  const addressField = (
    <Input
      size="sm"
      type="url"
      aria-label={copy.baseUrlLabel}
      value={baseURL.value}
      disabled={baseURL.disabled}
      placeholder={copy.baseUrlLabel}
      onChange={(event) => baseURL.onChange(event.target.value)}
      onBlur={baseURL.onBlur}
    />
  )
  return (
    <SettingsCard
      ref={cardRef}
      data-business-model-provider-config-card
      className={StyleUtils.cn('velar-settings-card-overflow-visible', className)}
    >
      <SettingsRow title={copy.providerLabel} description={copy.providerHint}>
        <IconButton
          size="icon-sm"
          variant="ghost"
          label={copy.revealFileLabel}
          onClick={control.revealFile}
        >
          <FolderOpenIcon size={16} />
        </IconButton>
        <Select
          aria-label={copy.providerLabel}
          size="sm"
          value={provider.value}
          disabled={provider.disabled}
          options={provider.options}
          onChange={provider.onChange}
        />
      </SettingsRow>

      {connection && (
        <section className={cx('connections')} aria-label={connection.listLabel}>
          <div className={cx('toolbar')}>
            <span>{connection.listLabel}</span>
            <IconButton
              size="icon-sm"
              label={connection.addLabel}
              disabled={provider.disabled}
              onClick={() => {
                setCollapsed(null)
                connection.add()
              }}
            >
              <PlusIcon size={16} />
            </IconButton>
          </div>
          {connection.rows.map((row) => {
            const expanded = row.id === connection.selected && collapsed !== row.id
            return (
              <div key={row.id} className={cx('group')}>
                <div className={cx('heading')}>
                  <button
                    type="button"
                    className={cx('summary')}
                    aria-expanded={expanded}
                    disabled={provider.disabled}
                    onClick={() => {
                      setCollapsed(expanded ? row.id : null)
                      if (row.id !== connection.selected) connection.select(row.id)
                    }}
                  >
                    <CaretRightIcon size={14} aria-hidden="true" />
                    <span className={cx('name')}>{row.label}</span>
                    <span className={cx('address')}>{row.address}</span>
                  </button>
                  <IconButton
                    size="icon-sm"
                    className={cx('remove')}
                    label={`${connection.removeLabel} · ${row.label}`}
                    disabled={provider.disabled}
                    onClick={() => connection.remove(row.id)}
                  >
                    <TrashIcon size={15} />
                  </IconButton>
                </div>
                {expanded && (
                  <div className={cx('fields')}>
                    <label>
                      <span>{connection.nameLabel}</span>
                      <Input
                        size="sm"
                        disabled={provider.disabled}
                        placeholder={row.label}
                        value={connection.name.value}
                        onChange={(event) => connection.name.update(event.target.value)}
                        onBlur={connection.name.handleBlur}
                      />
                    </label>
                    <label>
                      <span>{copy.baseUrlLabel}</span>
                      {addressField}
                    </label>
                    <div>
                      <span>{copy.apiKeyLabel}</span>
                      {keyField}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </section>
      )}
      {!connection && !control.managedByCloud && (
        <>
          {baseURL.visible && (
            <SettingsRow title={copy.baseUrlLabel} description={copy.baseUrlHint} control="md">
              {addressField}
            </SettingsRow>
          )}
          <SettingsRow title={copy.apiKeyLabel} description={apiKey.hint} control="md">
            {keyField}
          </SettingsRow>
        </>
      )}
    </SettingsCard>
  )
}

export const ModelProviderConfigCard = memo(ModelProviderConfigCardImpl)
ModelProviderConfigCard.displayName = 'ModelProviderConfigCard'
