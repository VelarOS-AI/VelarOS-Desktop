export type ChatInputSendButtonTone = 'active' | 'disabled' | 'submitting'

export interface ChatInputInteractionStateInput {
  disabled: boolean
  fileCount: number
  hideSubmit: boolean
  isStreaming: boolean
  isSubmitting: boolean
  value: string
}

export interface ChatInputInteractionState {
  canSend: boolean
  composerDisabled: boolean
  sendButtonTone: ChatInputSendButtonTone
}

export interface ChatInputStopStateInput {
  hideSubmit?: boolean
  isStreaming: boolean
  isStopPending: boolean
  onStopAvailable: boolean
}

export interface ChatInputStopState {
  showStopButton: boolean
  stopButtonDisabled: boolean
  stopButtonPending: boolean
}

function hasDraftContent(value: string, fileCount: number): boolean {
  return value.trim().length > 0 || fileCount > 0
}

export function resolveChatInputInteractionState({
  disabled,
  fileCount,
  hideSubmit,
  isStreaming,
  isSubmitting,
  value,
}: ChatInputInteractionStateInput): ChatInputInteractionState {
  const canSend =
    !hideSubmit &&
    !disabled &&
    !isStreaming &&
    !isSubmitting &&
    hasDraftContent(value, fileCount)

  return {
    canSend,
    composerDisabled: disabled || isSubmitting,
    sendButtonTone: isSubmitting ? 'submitting' : canSend ? 'active' : 'disabled',
  }
}

export function resolveChatInputStopState({
  hideSubmit = false,
  isStreaming,
  isStopPending,
  onStopAvailable,
}: ChatInputStopStateInput): ChatInputStopState {
  const showStopButton = !hideSubmit && isStreaming && onStopAvailable
  const stopButtonPending = showStopButton && isStopPending

  return {
    showStopButton,
    stopButtonDisabled: stopButtonPending,
    stopButtonPending,
  }
}
