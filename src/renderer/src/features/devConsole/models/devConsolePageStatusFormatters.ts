/**
 * i18n-backed label formatters for Dev Console target / runtime / watchdog status enums.
 */
import type { MessageKey } from '@/i18n'

export interface DevConsoleTargetStatusFormatters {
  formatTargetProcessStatus: (status: string | undefined) => string
  formatTargetRuntimeStatus: (status: string | undefined) => string
  formatTargetWatchdogStatus: (status: string | undefined) => string
}

function toStatusLabel(status: string): string {
  return status.replace(/-/g, ' ')
}

export function createDevConsoleTargetStatusFormatters(
  translate: (key: MessageKey) => string
): DevConsoleTargetStatusFormatters {
  return {
    formatTargetProcessStatus(status: string | undefined): string {
      switch (status) {
        case 'idle':
          return translate('devConsole.targetProcessStatus.idle')
        case 'starting':
          return translate('devConsole.targetProcessStatus.starting')
        case 'running':
          return translate('devConsole.targetProcessStatus.running')
        case 'stopping':
          return translate('devConsole.targetProcessStatus.stopping')
        case 'exited':
          return translate('devConsole.targetProcessStatus.exited')
        case 'failed':
          return translate('devConsole.targetProcessStatus.failed')
        case undefined:
          return '-'
        default:
          return status ? toStatusLabel(status) : '-'
      }
    },
    formatTargetRuntimeStatus(status: string | undefined): string {
      switch (status) {
        case 'idle':
          return translate('status.idle')
        case 'running':
          return translate('status.running')
        case 'completed':
          return translate('status.completed')
        case 'aborted':
          return translate('status.aborted')
        case 'failed':
          return translate('status.failed')
        case 'max-steps':
          return translate('status.maxSteps')
        case 'awaiting-confirmation':
          return translate('status.awaitingConfirmation')
        case 'awaiting-input':
          return translate('status.awaitingInput')
        case 'context-compacting':
          return translate('status.contextCompacting')
        case undefined:
          return '-'
        default:
          return status ? toStatusLabel(status) : '-'
      }
    },
    formatTargetWatchdogStatus(status: string | undefined): string {
      switch (status) {
        case 'ok':
          return translate('devConsole.targetWatchdogStatus.ok')
        case 'warning':
          return translate('devConsole.targetWatchdogStatus.warning')
        case 'stale':
          return translate('devConsole.targetWatchdogStatus.stale')
        case 'unavailable':
          return translate('devConsole.targetWatchdogStatus.unavailable')
        case undefined:
          return '-'
        default:
          return status ? toStatusLabel(status) : '-'
      }
    },
  }
}
