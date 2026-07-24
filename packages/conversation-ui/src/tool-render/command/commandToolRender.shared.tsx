import { CheckCircleIcon, ClockCountdownIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { isEmpty,isPlainObject, isString, isTrue, numberOrNull, optionalWhen, toOptional } from '@velaros/core'
import type {
  AppLocale,
  ToolCallBlock,
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
  WorkspaceVerificationSummary,
} from '@velaros/core/types'

import { conversationTranslate } from '../../i18n'

import styles from './CommandToolRender.module.css'

export interface CommandToolArgs {
  command?: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
}

export function normalizeArgs(value: any): CommandToolArgs {
  if (!isPlainObject(value)) return {}

  const record = value
  return {
    command: optionalWhen(isString, record.command),
    cwd: optionalWhen(isString, record.cwd),
    timeoutMs: toOptional(numberOrNull(record.timeoutMs)),
    background: isTrue(record.background),
  }
}

export function getStatusLabel(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>,
  locale: AppLocale
): string {
  if (block.isRunning) return conversationTranslate(locale, 'commandTool.statusRunning')

  if (block.error) return conversationTranslate(locale, 'commandTool.statusFailed')

  if (result?.backgroundProcess) return conversationTranslate(locale, 'commandTool.statusBackground')

  if (result?.timedOut) return conversationTranslate(locale, 'commandTool.statusTimedOut')

  return conversationTranslate(locale, 'commandTool.statusCompleted')
}

export function getStatusTone(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>
): 'running' | 'success' | 'error' | 'warning' {
  if (block.isRunning) return 'running'

  if (block.error) return 'error'

  if (result?.timedOut) return 'warning'

  return 'success'
}

export function getStatusIcon(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>
): ReactElement {
  if (block.isRunning) return <span className={styles.runningStatusDot} aria-hidden="true" />

  if (block.error) return <WarningCircleIcon size={13} weight="fill" />

  if (result?.timedOut) return <ClockCountdownIcon size={13} weight="fill" />

  return <CheckCircleIcon size={13} weight="fill" />
}

export function inferCommandPurpose(
  command: string,
  locale: AppLocale,
  verification?: LooseOptional<WorkspaceVerificationSummary>,
  backgroundProcess?: LooseOptional<WorkspaceBackgroundProcessInfo>
): string {
  if (backgroundProcess?.reason) return backgroundProcess.reason

  switch (verification?.kind) {
    case 'typecheck':
      return conversationTranslate(locale, 'commandTool.purposeTypecheck')
    case 'lint':
      return conversationTranslate(locale, 'commandTool.purposeLint')
    case 'test':
      return conversationTranslate(locale, 'commandTool.purposeTest')
    case 'build':
      return conversationTranslate(locale, 'commandTool.purposeBuild')
  }

  const tokens = command
    .trim()
    .split(/\s+/)
    .filter((value) => !!value)
  const first = tokens[0]?.toLowerCase() ?? ''
  const second = tokens[1]?.toLowerCase() ?? ''
  const third = tokens[2]?.toLowerCase() ?? ''

  if (first === 'git') {
    switch (second) {
      case 'status':
        return conversationTranslate(locale, 'commandTool.purposeGitStatus')
      case 'diff':
        return conversationTranslate(locale, 'commandTool.purposeGitDiff')
      case 'add':
        return conversationTranslate(locale, 'commandTool.purposeGitAdd')
      case 'commit':
        return conversationTranslate(locale, 'commandTool.purposeGitCommit')
      case 'checkout':
      case 'switch':
        return conversationTranslate(locale, 'commandTool.purposeGitSwitch')
      default:
        return conversationTranslate(locale, 'commandTool.purposeGitGeneric')
    }
  }

  if (first === 'npm' || first === 'pnpm' || first === 'yarn' || first === 'bun') {
    const scriptName = second === 'run' ? third : second

    switch (scriptName) {
      case 'install':
      case 'i':
      case 'add':
        return conversationTranslate(locale, 'commandTool.purposeInstallDeps')
      case 'dev':
        return conversationTranslate(locale, 'commandTool.purposeStartDev')
      case 'start':
      case 'serve':
      case 'preview':
        return conversationTranslate(locale, 'commandTool.purposeStartLocal')
      case 'build':
        return conversationTranslate(locale, 'commandTool.purposeBuild')
      case 'test':
        return conversationTranslate(locale, 'commandTool.purposeTest')
      case 'lint':
        return conversationTranslate(locale, 'commandTool.purposeLintGeneric')
      case 'typecheck':
        return conversationTranslate(locale, 'commandTool.purposeTypecheckGeneric')
    }
  }

  if (first === 'python' || first === 'python3' || first === 'uv') return conversationTranslate(locale, 'commandTool.purposePython')

  if (first === 'rg' || first === 'find' || first === 'ls' || first === 'cat' || first === 'sed') return conversationTranslate(locale, 'commandTool.purposeInspectFiles')

  return conversationTranslate(locale, 'commandTool.purposeShell')
}

export function summarizeOutput(
  result: Nullable<WorkspaceCommandResult>,
  locale: AppLocale
): Nullable<string> {
  if (!result) return null

  if (result.backgroundProcess) {
    const portDetail = !isEmpty(result.backgroundProcess.ports)
      ? ` ${conversationTranslate(locale, 'commandTool.backgroundPorts', {
          ports: result.backgroundProcess.ports.join(', '),
        })}`
      : ''
    return `${conversationTranslate(locale, 'commandTool.backgroundStarted')}${portDetail}`.trim()
  }

  if (result.timedOut) return conversationTranslate(locale, 'commandTool.timedOut')

  if (result.success) return conversationTranslate(locale, 'commandTool.finished')

  return null
}
