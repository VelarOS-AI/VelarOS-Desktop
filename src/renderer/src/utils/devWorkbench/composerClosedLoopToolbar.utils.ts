export type ClosedLoopToolbarTone = 'disabled' | 'ready' | 'sending' | 'stop' | 'stop-pending'

export interface ClosedLoopToolbarStateInput {
  canRunClosedLoopAction: boolean
  closedLoopActionCanStop: boolean
  closedLoopActionIsSending: boolean
  closedLoopActionStopPending: boolean
}

export interface ClosedLoopToolbarState {
  disabled: boolean
  showSpinner: boolean
  tone: ClosedLoopToolbarTone
}

export function resolveClosedLoopToolbarState({
  canRunClosedLoopAction,
  closedLoopActionCanStop,
  closedLoopActionIsSending,
  closedLoopActionStopPending,
}: ClosedLoopToolbarStateInput): ClosedLoopToolbarState {
  const showSpinner = closedLoopActionIsSending || closedLoopActionStopPending
  const disabled =
    showSpinner || (!closedLoopActionCanStop && !canRunClosedLoopAction)
  const tone: ClosedLoopToolbarTone = closedLoopActionStopPending
    ? 'stop-pending'
    : closedLoopActionIsSending
      ? 'sending'
      : closedLoopActionCanStop
        ? 'stop'
        : canRunClosedLoopAction
          ? 'ready'
          : 'disabled'

  return {
    disabled,
    showSpinner,
    tone,
  }
}
