import { memo, type ReactElement } from 'react'

import type { ReasoningLanguagePreference } from '@velaros/core/types'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

export interface ThinkingTranslationSettingsCardProps {
  className?: string
  copy: {
    autoTranslateLabel: string
    autoTranslateHint: string
    reasoningLanguageLabel: string
    reasoningLanguageHint: string
  }
  autoTranslateThinking: boolean
  reasoningLanguage: ReasoningLanguagePreference
  reasoningLanguageOptions: Array<{ value: ReasoningLanguagePreference; label: string }>
  onAutoTranslateThinkingChange: (enabled: boolean) => void
  onReasoningLanguageChange: (preference: ReasoningLanguagePreference) => void
}

function ThinkingTranslationSettingsCardImpl({
  className,
  copy,
  autoTranslateThinking,
  reasoningLanguage,
  reasoningLanguageOptions,
  onAutoTranslateThinkingChange,
  onReasoningLanguageChange,
}: ThinkingTranslationSettingsCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-thinking-translation-settings-card
      className={StyleUtils.cn(className)}
    >
      <SettingsRow title={copy.autoTranslateLabel} description={copy.autoTranslateHint}>
        <Switch
          checked={autoTranslateThinking}
          size="sm"
          aria-label={copy.autoTranslateLabel}
          onCheckedChange={onAutoTranslateThinkingChange}
        />
      </SettingsRow>
      <SettingsRow title={copy.reasoningLanguageLabel} description={copy.reasoningLanguageHint}>
        <Select
          size="sm"
          value={reasoningLanguage}
          options={reasoningLanguageOptions}
          onChange={onReasoningLanguageChange}
        />
      </SettingsRow>
    </SettingsCard>
  )
}

export const ThinkingTranslationSettingsCard = memo(ThinkingTranslationSettingsCardImpl)
ThinkingTranslationSettingsCard.displayName = 'ThinkingTranslationSettingsCard'
