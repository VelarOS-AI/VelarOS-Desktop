import { type ReactElement } from 'react'

import type { ChatProviderId } from '@shared/types'
import { ProviderModelSelectionControl } from '@components/business/model'
import type { ProviderModelSelectOption } from '@utils/model/modelOptions.utils'

import { ChatBranchControl } from '../ChatBranchControl'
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

/** 与聊天输入控制形态一致，但外壳控制由聊天组合器控制合入。 */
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
      <ChatBranchControl />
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
        ...input,
        chrome: {
          ...input.chrome,
          leftActions,
          rightActions,
          bottomSlot,
        },
      }}
    />
  )
}
