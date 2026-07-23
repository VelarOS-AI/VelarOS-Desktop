import { type ChangeEvent, memo, type ReactElement, type ReactNode, useCallback } from 'react'

import { isBoolean } from '@velaros/core'
import type { AuxiliaryModelProviderTarget, AuxiliaryModelTaskId } from '@velaros/core/types'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/model/EmbeddingModelSettingsCard.module.css'

export interface AuxiliaryModelSettingsItem {
  taskId: AuxiliaryModelTaskId
  title: string
  description: string
  enabled?: boolean
  enabledLabel?: string
  providerSelection: AuxiliaryModelProviderTarget
  providerOptions: Array<SelectOption<AuxiliaryModelProviderTarget>>
  modelDraft: string
  modelLabel: string
  modelHint: string
  modelPlaceholder: string
  setModelDraft: (value: string) => void
  onEnabledChange?: (enabled: boolean) => void
  onProviderChange: (value: AuxiliaryModelProviderTarget) => void
  onModelDraftCommit: () => void
}

export interface AuxiliaryModelSettingsCardProps {
  className?: string
  leadingContent?: ReactNode
  items: AuxiliaryModelSettingsItem[]
}

function AuxiliaryModelSettingsRow({ item }: { item: AuxiliaryModelSettingsItem }): ReactElement {
  const handleModelChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      item.setModelDraft(event.target.value)
    },
    [item]
  )

  return (
    <>
      <SettingsRow title={item.title} description={item.description}>
        <div className={styles.controlGroup}>
          {isBoolean(item.enabled) && item.enabledLabel && item.onEnabledChange && (
            <Switch
              checked={item.enabled}
              size="sm"
              aria-label={item.enabledLabel}
              onCheckedChange={item.onEnabledChange}
            />
          )}
          <Select<AuxiliaryModelProviderTarget>
            className={styles.selectControl}
            size="sm"
            value={item.providerSelection}
            options={item.providerOptions}
            onChange={item.onProviderChange}
          />
        </div>
      </SettingsRow>

      {item.providerSelection !== 'chat-config' && (
        <SettingsRow title={item.modelLabel} description={item.modelHint}>
          <div className={styles.controlAnchor}>
            <Input
              className={styles.modelInput}
              size="sm"
              value={item.modelDraft}
              placeholder={item.modelPlaceholder}
              aria-label={item.modelLabel}
              onChange={handleModelChange}
              onBlur={item.onModelDraftCommit}
            />
          </div>
        </SettingsRow>
      )}
    </>
  )
}

function AuxiliaryModelSettingsCardImpl({
  className,
  leadingContent,
  items,
}: AuxiliaryModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-auxiliary-model-settings-card
      className={StyleUtils.cn('velar-settings-card-overflow-visible', className)}
    >
      {leadingContent}
      {items.map((item) => (
        <AuxiliaryModelSettingsRow key={item.taskId} item={item} />
      ))}
    </SettingsCard>
  )
}

export const AuxiliaryModelSettingsCard = memo(AuxiliaryModelSettingsCardImpl)
AuxiliaryModelSettingsCard.displayName = 'AuxiliaryModelSettingsCard'
