import { memo, type ReactElement } from 'react'

import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

export interface ThinkingTranslationSettingsCardProps {
  className?: string
  copy: {
    autoTranslateLabel: string
    autoTranslateHint: string
  }
  autoTranslateThinking: boolean
  onAutoTranslateThinkingChange: (enabled: boolean) => void
}

export type ThinkingTranslationSettingsRowProps = Omit<
  ThinkingTranslationSettingsCardProps,
  'className'
>

function ThinkingTranslationSettingsRowImpl({
  copy,
  autoTranslateThinking,
  onAutoTranslateThinkingChange,
}: ThinkingTranslationSettingsRowProps): ReactElement {
  return (
    <SettingsRow title={copy.autoTranslateLabel} description={copy.autoTranslateHint}>
      <Switch
        checked={autoTranslateThinking}
        size="sm"
        aria-label={copy.autoTranslateLabel}
        onCheckedChange={onAutoTranslateThinkingChange}
      />
    </SettingsRow>
  )
}

function ThinkingTranslationSettingsCardImpl({
  className,
  copy,
  autoTranslateThinking,
  onAutoTranslateThinkingChange,
}: ThinkingTranslationSettingsCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-thinking-translation-settings-card
      className={StyleUtils.cn(className)}
    >
      <ThinkingTranslationSettingsRowImpl
        copy={copy}
        autoTranslateThinking={autoTranslateThinking}
        onAutoTranslateThinkingChange={onAutoTranslateThinkingChange}
      />
    </SettingsCard>
  )
}

export const ThinkingTranslationSettingsRow = memo(ThinkingTranslationSettingsRowImpl)
ThinkingTranslationSettingsRow.displayName = 'ThinkingTranslationSettingsRow'

export const ThinkingTranslationSettingsCard = memo(ThinkingTranslationSettingsCardImpl)
ThinkingTranslationSettingsCard.displayName = 'ThinkingTranslationSettingsCard'
