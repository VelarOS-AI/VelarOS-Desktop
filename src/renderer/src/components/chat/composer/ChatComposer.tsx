import type { ReactElement } from 'react'
import type { ChatPromptFeatureId } from '@shared/types'
import { Select } from '@/components/ui'
import { ChatContextUsageIndicator } from '../ChatContextUsageIndicator'
import { ChatInput, type ChatInputSendDraft } from './ChatInput'

export interface ChatComposerSelectControl {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  disabled?: boolean
  onChange: (value: string) => void
}

export interface ChatComposerInputControl {
  value: string
  files: File[]
  placeholder: string
  disabled?: boolean
  isStreaming: boolean
  hideSubmit?: boolean
  promptFeatures?: ChatPromptFeatureId[]
  onValueChange: (value: string) => void
  onFilesChange?: (files: File[]) => void
  onPromptFeaturesChange?: (features: ChatPromptFeatureId[]) => void
  onSend: (draft?: ChatInputSendDraft) => void
  onStop: () => void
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
}

export function ChatComposer({ control }: ChatComposerProps): ReactElement {
  const { input, selector, leftSlot, rightSlot, bottomSlot } = control
  const leftActions = selector?.options.length ? (
    <>
      <Select
        variant="bare"
        size="sm"
        placeholder={selector.label}
        value={selector.value}
        options={selector.options}
        disabled={selector.disabled}
        onChange={selector.onChange}
      />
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
      control={{
        ...input,
        leftActions,
        rightActions,
        bottomSlot,
      }}
    />
  )
}
