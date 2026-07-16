import { type ReactElement } from 'react'

import type { ChatProviderId } from '@velaros/core/types'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { ProviderModelSelectOption } from '@utils/model/modelOptions.utils'

import { ChatContextUsageIndicator } from '../ChatContextUsageIndicator'

import { ChatInput, type ChatInputChromeControl, type ChatInputControl } from './ChatInput'
import { ComposerModelRunSelector } from './ComposerModelRunSelector'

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
  scopeKey?: string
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

export function ChatComposer({ control, density = 'default' }: ChatComposerProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const { input, modelSelector, leftSlot, rightSlot, bottomSlot } = control

  const combinedModelRunSelectorAction = !!(
    modelSelector ||
    input.runProfile ||
    input.thinkingDepth ||
    input.thinkingVisibility ||
    input.pureChat
  ) && (
    <ComposerModelRunSelector
      t={t}
      modelSelector={modelSelector}
      runProfile={input.runProfile}
      thinkingDepth={input.thinkingDepth}
      thinkingVisibility={input.thinkingVisibility}
      pureChat={input.pureChat}
      density={density}
    />
  )

  const chatInputControl: ChatInputControl = {
    ...input,
    chrome: {
      ...input.chrome,
      leftActions: (
        <>
          {combinedModelRunSelectorAction}
          {leftSlot}
        </>
      ),
      rightActions: (
        <>
          {rightSlot}
          <ChatContextUsageIndicator variant="icon" />
        </>
      ),
      bottomSlot,
    },
  }

  return <ChatInput key={control.scopeKey} density={density} control={chatInputControl} />
}
