import { type ReactElement, useLayoutEffect, useMemo, useState } from 'react'

import { type CascadingMenuSubmenuLayout } from '@velaros/ui-foundation'

import type { ChatProviderId } from '@shared/types'
import { ProviderModelSelectionControl } from '@components/business/model'
import { isModelSelectionMenuEligibleForSubmenuInline } from '@hooks/chat/composer/composerAddMenuInlineEligibility'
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
  /** 传给输入框的加号菜单；未传时按密度自动选择。 */
  addMenuSubmenuLayout?: CascadingMenuSubmenuLayout
}

export function ChatComposer({
  control,
  density = 'default',
  addMenuSubmenuLayout,
}: ChatComposerProps): ReactElement {
  const { input, modelSelector, leftSlot, rightSlot, bottomSlot } = control
  const modelMenuLightContent = useMemo(
    () =>
      modelSelector
        ? isModelSelectionMenuEligibleForSubmenuInline(modelSelector.providers)
        : false,
    [modelSelector]
  )

  const [resolvedCascadingSubmenuLayout, setResolvedCascadingSubmenuLayout] =
    useState<Nullable<CascadingMenuSubmenuLayout>>(null)

  useLayoutEffect(() => {
    setResolvedCascadingSubmenuLayout(null)
  }, [addMenuSubmenuLayout, modelMenuLightContent])

  const modelSubmenuLayout =
    resolvedCascadingSubmenuLayout ?? addMenuSubmenuLayout ?? 'flyout'

  const modelSelectorAction = modelSelector ? (
    <ProviderModelSelectionControl
      label={modelSelector.label}
      provider={modelSelector.provider}
      model={modelSelector.model}
      providers={modelSelector.providers}
      disabled={modelSelector.disabled}
      onChange={modelSelector.onChange}
      submenuLayout={modelSubmenuLayout}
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
      addMenuSubmenuLayout={addMenuSubmenuLayout}
      cascadingMenuAuxiliaryLightContent={modelMenuLightContent}
      onResolvedCascadingSubmenuLayout={
        modelSelector ? setResolvedCascadingSubmenuLayout : undefined
      }
      control={{
        input: input.input,
        attachments: input.attachments,
        queue: input.queue,
        execution: input.execution,
        orchestrator: input.orchestrator,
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
