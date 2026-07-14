import { type ChangeEvent, memo, type ReactElement, useCallback } from 'react'

import type { ContextSummarizerProviderTarget } from '@velaros/core/types'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/model/EmbeddingModelSettingsCard.module.css'

export interface ContextSummarizerModelSettingsCardCopy {
  summarizerProviderLabel: string
  summarizerProviderHint: string
  summarizerModelLabel: string
  summarizerModelHint: string
  summarizerModelPlaceholder: string
}

export interface ContextSummarizerModelSettingsCardProps {
  className?: string
  copy: ContextSummarizerModelSettingsCardCopy
  /** 选择器使用的归一化摘要 provider，缺省回落到 `chat-config`（复用主对话模型）。 */
  providerSelection: ContextSummarizerProviderTarget
  providerOptions: Array<SelectOption<ContextSummarizerProviderTarget>>
  modelDraft: string
  /** provider 选择是否为 Auto（复用主对话模型），此时隐藏模型输入行。 */
  modelInputDisabled: boolean
  setModelDraft: (value: string) => void
  onProviderChange: (value: ContextSummarizerProviderTarget) => void
  onModelDraftCommit: () => void
}

export function ContextSummarizerModelSettingsRows({
  copy,
  providerSelection,
  providerOptions,
  modelDraft,
  modelInputDisabled,
  setModelDraft,
  onProviderChange,
  onModelDraftCommit,
}: Omit<ContextSummarizerModelSettingsCardProps, 'className'>): ReactElement {
  const handleModelChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      setModelDraft(event.target.value)
    },
    [setModelDraft]
  )

  return (
    <>
      <SettingsRow title={copy.summarizerProviderLabel} description={copy.summarizerProviderHint}>
        <div className={styles.controlAnchor}>
          <Select<ContextSummarizerProviderTarget>
            className={styles.selectControl}
            size="sm"
            value={providerSelection}
            options={providerOptions}
            onChange={onProviderChange}
          />
        </div>
      </SettingsRow>

      {!modelInputDisabled && (
        <SettingsRow title={copy.summarizerModelLabel} description={copy.summarizerModelHint}>
          <div className={styles.controlAnchor}>
            <Input
              className={styles.modelInput}
              size="sm"
              value={modelDraft}
              placeholder={copy.summarizerModelPlaceholder}
              aria-label={copy.summarizerModelLabel}
              onChange={handleModelChange}
              onBlur={onModelDraftCommit}
            />
          </div>
        </SettingsRow>
      )}
    </>
  )
}

function ContextSummarizerModelSettingsCardImpl({
  className,
  ...rowsProps
}: ContextSummarizerModelSettingsCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-context-summarizer-model-settings-card
      className={StyleUtils.cn('velar-settings-card-overflow-visible', className)}
    >
      <ContextSummarizerModelSettingsRows {...rowsProps} />
    </SettingsCard>
  )
}

export const ContextSummarizerModelSettingsCard = memo(ContextSummarizerModelSettingsCardImpl)
ContextSummarizerModelSettingsCard.displayName = 'ContextSummarizerModelSettingsCard'
