export type ChatInputSendButtonTone = 'active' | 'disabled' | 'submitting'
export type ChatInputPrimaryActionKind = 'send' | 'sending' | 'stop'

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

export interface ChatInputPrimaryActionStateInput {
  disabled: boolean
  fileCount: number
  hideSubmit: boolean
  isRunActive: boolean
  isStopAvailable: boolean
  isStopPending: boolean
  isSubmitting: boolean
  value: string
}

export interface ChatInputPrimaryActionState {
  kind: ChatInputPrimaryActionKind
  showButton: boolean
  canSend: boolean
  disabled: boolean
  pending: boolean
}

export interface ChatInputPrimaryActionStopHandlerInput {
  onStopAvailable: boolean
  handleStopRequest: () => void
}

function hasDraftContent(value: string, fileCount: number): boolean {
  return !value.isBlank || fileCount > 0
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

export function resolveChatInputPrimaryActionState({
  disabled,
  fileCount,
  hideSubmit,
  isRunActive,
  isStopAvailable,
  isStopPending,
  isSubmitting,
  value,
}: ChatInputPrimaryActionStateInput): ChatInputPrimaryActionState {
  const showButton = !hideSubmit
  const canSend =
    showButton &&
    !disabled &&
    !isRunActive &&
    !isSubmitting &&
    hasDraftContent(value, fileCount)

  if (!showButton)
    return {
      kind: 'send',
      showButton: false,
      canSend: false,
      disabled: true,
      pending: false,
    }

  if (isRunActive && isStopAvailable)
    return {
      kind: 'stop',
      showButton: true,
      canSend: false,
      disabled: isStopPending,
      pending: isStopPending,
    }

  if (isSubmitting || isRunActive)
    return {
      kind: 'sending',
      showButton: true,
      canSend: false,
      disabled: true,
      pending: true,
    }

  return {
    kind: 'send',
    showButton: true,
    canSend,
    disabled: !canSend,
    pending: false,
  }
}

export function resolveChatInputPrimaryActionStopHandler({
  onStopAvailable,
  handleStopRequest,
}: ChatInputPrimaryActionStopHandlerInput): (() => void) | undefined {
  return optionalWhen(onStopAvailable, handleStopRequest)
}
