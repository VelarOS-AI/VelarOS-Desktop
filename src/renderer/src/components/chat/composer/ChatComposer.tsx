import type { ReactElement } from 'react'

import { type CascadingMenuSubmenuLayout,Select } from '@velaros/ui-foundation'

import { ModelSelectionControl } from '@components/business/model'

import { ChatContextUsageIndicator } from '../ChatContextUsageIndicator'

import { ChatInput, type ChatInputChromeControl, type ChatInputControl } from './ChatInput'

export interface ChatComposerSelectControl {
  kind?: 'model' | 'generic'
  label: string
  value: string
  options: Array<{ value: string; label: string; description?: string }>
  disabled?: boolean
  onChange: (value: string) => void
}

/** Same shape as `ChatInputControl` except shell chrome merges in from `ChatComposerControl`. */
export type ChatComposerInputControl = Omit<ChatInputControl, 'chrome'> & {
  chrome?: Pick<ChatInputChromeControl, 'hideSubmit'>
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
  /** Passed to `ChatInput` for the + menu; defaults from `density` when omitted. */
  addMenuSubmenuLayout?: CascadingMenuSubmenuLayout
}

export function ChatComposer({
  control,
  density = 'default',
  addMenuSubmenuLayout,
}: ChatComposerProps): ReactElement {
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
      addMenuSubmenuLayout={addMenuSubmenuLayout}
      control={{
        input: input.input,
        attachments: input.attachments,
        queue: input.queue,
        orchestrator: input.orchestrator,
        features: input.features,
        streaming: input.streaming,
        chrome: {
          hideSubmit: input.chrome?.hideSubmit,
          leftActions,
          rightActions,
          bottomSlot,
        },
      }}
    />
  )
}
