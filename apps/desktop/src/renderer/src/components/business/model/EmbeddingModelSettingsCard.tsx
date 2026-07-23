import { memo, type ReactElement } from 'react'

import type { EmbeddingProviderTarget } from '@velaros/core/types'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { TextSelect, type TextSelectOption } from '@velaros/ui/primitives/forms/TextSelect'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/model/EmbeddingModelSettingsCard.module.css'

export interface EmbeddingModelSettingsCardCopy {
  embeddingProviderLabel: string
  embeddingProviderHint: string
  embeddingModelLabel: string
  embeddingModelHint: string
  embeddingModelPlaceholder: string
}

export interface EmbeddingModelSettingsCardProps {
  className?: string
  copy: EmbeddingModelSettingsCardCopy
  /** 选择器使用的归一化 embedding provider，缺省回落到 `auto`。 */
  providerSelection: EmbeddingProviderTarget
  providerOptions: Array<SelectOption<EmbeddingProviderTarget>>
  modelDraft: string
  modelOptions: TextSelectOption[]
  modelLoading: boolean
  modelInputVisible: boolean
  modelInputDisabled: boolean
  setModelDraft: (value: string) => void
  onProviderChange: (value: EmbeddingProviderTarget) => void
  onModelOptionsOpen: () => void
  onModelDraftCommit: (value?: string) => void
}

export function EmbeddingModelSettingsRows({
  copy,
  providerSelection,
  providerOptions,
  modelDraft,
  modelOptions,
  modelLoading,
  modelInputVisible,
  modelInputDisabled,
  setModelDraft,
  onProviderChange,
  onModelOptionsOpen,
  onModelDraftCommit,
}: Omit<EmbeddingModelSettingsCardProps, 'className'>): ReactElement {
  return (
    <>
      <SettingsRow title={copy.embeddingProviderLabel} description={copy.embeddingProviderHint}>
        <div className={styles.controlAnchor}>
          <Select<EmbeddingProviderTarget>
            className={styles.selectControl}
            size="sm"
            value={providerSelection}
            options={providerOptions}
            onChange={onProviderChange}
          />
        </div>
      </SettingsRow>

      {modelInputVisible && (
        <SettingsRow title={copy.embeddingModelLabel} description={copy.embeddingModelHint}>
          <div className={styles.controlAnchor}>
            <TextSelect
              label={copy.embeddingModelLabel}
              placeholder={copy.embeddingModelPlaceholder}
              value={modelDraft}
              options={modelOptions}
              disabled={modelInputDisabled}
              loading={modelLoading}
              onOpen={onModelOptionsOpen}
              onChange={setModelDraft}
              onCommit={onModelDraftCommit}
            />
          </div>
        </SettingsRow>
      )}
    </>
  )
}

function EmbeddingModelSettingsCardImpl({
  className,
  ...rowsProps
}: EmbeddingModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-embedding-model-settings-card
      className={StyleUtils.cn('velar-settings-card-overflow-visible', className)}
    >
      <EmbeddingModelSettingsRows {...rowsProps} />
    </SettingsCard>
  )
}

export const EmbeddingModelSettingsCard = memo(EmbeddingModelSettingsCardImpl)
EmbeddingModelSettingsCard.displayName = 'EmbeddingModelSettingsCard'
