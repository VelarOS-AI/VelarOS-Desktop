import { useRef, useState } from 'react'
import type { KeyboardEvent, MutableRefObject, RefObject } from 'react'

import type { TimerScope } from '@velaros/core/utils/TimerScope'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import type { MessageKey } from '@/i18n'

import { focusComposerTextareaWithCaretNextFrame } from './chatInputComposerFocus.utils'
import type { ChatInputManualTestPromptOption, ChatInputSendDraft } from './chatInputTypes'

export interface ChatInputVoiceInsertBridge {
  voiceBaseValueRef: MutableRefObject<string>
  isVoiceListening: () => boolean
}

export interface UseChatInputDraftActionsParams {
  value: string
  valueRef: MutableRefObject<string>
  onValueChange: (value: string) => void
  files: File[]
  filesRef: MutableRefObject<File[]>
  textareaRef: RefObject<Nullable<HTMLTextAreaElement>>
  disabled: boolean
  hideSubmit: boolean
  isStreaming: boolean
  onSend: (draft?: ChatInputSendDraft) => void | Promise<void>
  isComposing: MutableRefObject<boolean>
  voiceInsertBridgeRef: MutableRefObject<Nullable<ChatInputVoiceInsertBridge>>
  setComposerMenuOpenState: (open: boolean) => void
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  timers: TimerScope
}

export interface UseChatInputDraftActionsResult {
  requestSend: (draft?: ChatInputSendDraft) => Promise<void>
  enqueueVoiceSendDraft: (nextValue: string) => void
  isSubmitting: boolean
  handleKeyDown: (e: KeyboardEvent) => void
  handleSelectManualTestPrompt: (option: ChatInputManualTestPromptOption) => void
  insertTextAtCursor: (text: string) => void
  canSend: boolean
  sendButtonTitle: string
}

export function useChatInputDraftActions({
  value,
  valueRef,
  onValueChange,
  files,
  filesRef,
  textareaRef,
  disabled,
  hideSubmit,
  isStreaming,
  onSend,
  isComposing,
  voiceInsertBridgeRef,
  setComposerMenuOpenState,
  t,
  timers,
}: UseChatInputDraftActionsParams): UseChatInputDraftActionsResult {
  const onSendLatest = useLatest(onSend)
  const disabledLatest = useLatest(disabled)
  const isStreamingLatest = useLatest(isStreaming)
  const hideSubmitLatest = useLatest(hideSubmit)

  const isSubmittingRef = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function requestSend(draft?: ChatInputSendDraft): Promise<void> {
    if (isSubmittingRef.current || disabledLatest.current || hideSubmitLatest.current) {
      return
    }

    const sendDraft = draft ?? {
      value: valueRef.current,
      files: filesRef.current,
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)

    try {
      await onSendLatest.current(sendDraft)
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const enqueueVoiceSendDraft = useMemoizedFn((nextValue: string): void => {
    if (
      disabledLatest.current ||
      isStreamingLatest.current ||
      hideSubmitLatest.current ||
      isSubmittingRef.current
    ) {
      return
    }

    const nextFiles = filesRef.current

    if (nextValue.trim().isBlank && !nextFiles.length) {
      return
    }

    void requestSend({
      value: nextValue,
      files: nextFiles,
    })
  })

  function insertTextAtCursor(text: string): void {
    const textarea = textareaRef.current
    const bridge = voiceInsertBridgeRef.current

    if (!textarea) {
      onValueChange(`${value}${text}`)
      return
    }

    const selectionStart = textarea.selectionStart ?? value.length
    const selectionEnd = textarea.selectionEnd ?? value.length
    const nextValue = `${value.slice(0, selectionStart)}${text}${value.slice(selectionEnd)}`
    const nextCursor = selectionStart + text.length

    valueRef.current = nextValue
    if (bridge && !bridge.isVoiceListening()) {
      bridge.voiceBaseValueRef.current = nextValue
    }
    onValueChange(nextValue)

    focusComposerTextareaWithCaretNextFrame(textareaRef, nextCursor, timers)
  }

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (isComposing.current) return
    if (!hideSubmit && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!disabled && !isSubmitting && (!value.isBlank || !!files.length)) void requestSend()
    }
  }

  function handleSelectManualTestPrompt(option: ChatInputManualTestPromptOption): void {
    const bridge = voiceInsertBridgeRef.current
    valueRef.current = option.prompt
    if (bridge && !bridge.isVoiceListening()) {
      bridge.voiceBaseValueRef.current = option.prompt
    }
    onValueChange(option.prompt)
    setComposerMenuOpenState(false)
    focusComposerTextareaWithCaretNextFrame(textareaRef, option.prompt.length, timers)
  }

  const canSend =
    !hideSubmit && !disabled && !isStreaming && !isSubmitting && (!value.isBlank || !!files.length)
  const sendButtonTitle = isSubmitting ? t('chat.sendingMessage') : t('chat.sendMessage')

  return {
    requestSend,
    enqueueVoiceSendDraft,
    isSubmitting,
    handleKeyDown,
    handleSelectManualTestPrompt,
    insertTextAtCursor,
    canSend,
    sendButtonTitle,
  }
}
