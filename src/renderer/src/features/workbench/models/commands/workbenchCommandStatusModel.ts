import type { MessageKey } from '@/i18n/messages'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface WorkbenchCommandStatusState {
  commandResult: {
    success: boolean
    timedOut?: boolean
  } | null
  isRunningCommand: boolean
  isValidationStale: boolean
}

export function getWorkbenchCommandStatusLabel(
  state: WorkbenchCommandStatusState,
  t: Translate
): string {
  if (state.isRunningCommand) {
    return t('workbench.commandRunning')
  }

  if (state.isValidationStale) {
    return t('workbench.commandStale')
  }

  if (!state.commandResult) {
    return t('workbench.commandIdle')
  }

  if (state.commandResult.success) {
    return t('workbench.commandSucceeded')
  }

  return state.commandResult.timedOut
    ? t('workbench.commandTimedOut')
    : t('workbench.commandFailedStatus')
}
