import { type ReactElement } from 'react'

import type { ChatProviderId } from '@shared/types'
import { ProviderModelSelectionControl } from '@components/business/model'
import type { ProviderModelSelectOption } from '@utils/model/modelOptions.utils'

import { ChatContextUsageIndicator } from '../ChatContextUsageIndicator'

import { ChatInput, type ChatInputChromeControl, type ChatInputControl } from './ChatInput'

export interface ChatComposerModelSelectorControl {
  label: string
  provider: ChatProviderId
  model: string
  providers: ProviderModelSelectOption[]
  disabled?: boolean
  onChange: (provider: ChatProviderId, model: string) => void
}

/** Same shape as `ChatInputControl` except shell chrome merges in from `ChatComposerControl`. */
export type ChatComposerInputControl = Omit<ChatInputControl, 'chrome'> & {
  chrome?: Pick<ChatInputChromeControl, 'hideSubmit' | 'submitSlot'>
}

export interface ChatComposerControl {
  input: ChatComposerInputControl
  modelSelector?: ChatComposerModelSelectorControl
  leftSlot?: React.ReactNode
  rightSlot?: React.ReactNode
  bottomSlot?: React.ReactNode
}

interface ChatComposerProps {
  control: ChatComposerControl
  density?: 'default' | 'compact'
}

export function ChatComposer({
  control,
  density = 'default',
}: ChatComposerProps): ReactElement {
  const { input, modelSelector, leftSlot, rightSlot, bottomSlot } = control

  const modelSelectorAction = modelSelector ? (
    <ProviderModelSelectionControl
      label={modelSelector.label}
      provider={modelSelector.provider}
      model={modelSelector.model}
      providers={modelSelector.providers}
      disabled={modelSelector.disabled}
      onChange={modelSelector.onChange}
    />
  ) : null
  const leftActions = (
    <>
      {leftSlot}
      {modelSelectorAction}
    </>
  )
  const rightActions = (
    <>
      {rightSlot}
      <ChatContextUsageIndicator variant="icon" />
    </>
  )

  return (
    <ChatInput
      density={density}
      control={{
        input: input.input,
        attachments: input.attachments,
        queue: input.queue,
        execution: input.execution,
        orchestrator: input.orchestrator,
        toolSurface: input.toolSurface,
        runProfile: input.runProfile,
        features: input.features,
        streaming: input.streaming,
        chrome: {
          hideSubmit: input.chrome?.hideSubmit,
          submitSlot: input.chrome?.submitSlot,
          leftActions,
          rightActions,
          bottomSlot,
        },
      }}
    />
  )
}
