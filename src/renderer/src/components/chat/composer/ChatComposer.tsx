import type { ReactElement } from 'react'
import type { ChatPromptFeatureId } from '@shared/types'
import { ModelSelectionControl } from '@/components/business/model'
import type {
  ChatInputManualTestPromptOption,
  ChatInputQueuedDraft,
  ChatInputSkillOption,
} from './ChatInput'
import { Select } from '@/components/ui'
import { ChatContextUsageIndicator } from '../ChatContextUsageIndicator'
import { ChatInput, type ChatInputSendDraft } from './ChatInput'

export interface ChatComposerSelectControl {
  kind?: 'model' | 'generic'
  label: string
  value: string
  options: Array<{ value: string; label: string; description?: string }>
  disabled?: boolean
  onChange: (value: string) => void
}

export interface ChatComposerInputControl {
  value: string
  files: File[]
  placeholder: string
  disabled?: boolean
  isStreaming: boolean
  queuedDrafts?: ChatInputQueuedDraft[]
  isQueueDraining?: boolean
  hideSubmit?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  availableSkills?: ChatInputSkillOption[]
  selectedSkillIds?: string[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  onValueChange: (value: string) => void
  onFilesChange?: (files: File[]) => void
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
  onSelectedSkillIdsChange?: (skillIds: string[]) => void
  onSend: (draft?: ChatInputSendDraft) => void | Promise<void>
  onStop: () => void
  onQueuedDraftMove?: (id: string, direction: 'up' | 'down') => void
  onQueuedDraftRemove?: (id: string) => void
  onQueuedDraftUpdate?: (id: string, value: string) => void
  onQueuedDraftReturnToInput?: (id: string) => void
  onQueuedDraftRunNow?: (id: string) => void | Promise<void>
}

export interface ChatComposerControl {
  input: ChatComposerInputControl
  selector?: ChatComposerSelectControl
  leftSlot?: React.ReactNode
  rightSlot?: React.ReactNode
  bottomSlot?: React.ReactNode
}

interface ChatComposerProps {
  control: ChatComposerControl
  density?: 'default' | 'compact'
}

export function ChatComposer({ control, density = 'default' }: ChatComposerProps): ReactElement {
  const { input, selector, leftSlot, rightSlot, bottomSlot } = control
  const leftActions = selector?.options.length ? (
    <>
      {selector.kind === 'model' ? (
        <ModelSelectionControl
          variant="bare"
          size="sm"
          label={selector.label}
          value={selector.value}
          options={selector.options}
          disabled={selector.disabled}
          onChange={selector.onChange}
        />
      ) : (
        <Select
          variant="bare"
          size="sm"
          placeholder={selector.label}
          value={selector.value}
          options={selector.options}
          disabled={selector.disabled}
          onChange={selector.onChange}
        />
      )}
      {leftSlot}
    </>
  ) : (
    leftSlot
  )
  const rightActions = rightSlot ? (
    <>
      {rightSlot}
      <ChatContextUsageIndicator variant="icon" />
    </>
  ) : (
    <ChatContextUsageIndicator variant="icon" />
  )

  return (
    <ChatInput
      density={density}
      control={{
        ...input,
        leftActions,
        rightActions,
        bottomSlot,
      }}
    />
  )
}
