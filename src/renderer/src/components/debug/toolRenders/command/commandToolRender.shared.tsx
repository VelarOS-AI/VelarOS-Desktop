import { CheckCircleIcon, ClockCountdownIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import {
  type AppLocale,
  type ToolCallBlock,
  type WorkspaceBackgroundProcessInfo,
  type WorkspaceCommandResult,
  type WorkspaceVerificationSummary,
} from '@shared/types'
import { getToolDisplayName } from '@utils/tool/toolCallSummary.utils'
import { translateMessage } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'

export interface CommandToolArgs {
  command?: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
}

export function isCommandResult(value: unknown): value is WorkspaceCommandResult {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeArgs(value: unknown): CommandToolArgs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const record = value as Record<string, unknown>
  return {
    command: typeof record.command === 'string' ? record.command : undefined,
    cwd: typeof record.cwd === 'string' ? record.cwd : undefined,
    timeoutMs: typeof record.timeoutMs === 'number' ? record.timeoutMs : undefined,
    background: record.background === true,
  }
}

export function getCommandScopeLabel(toolName: string, locale: AppLocale): string {
  return getToolDisplayName(toolName, locale)
}

export function getStatusLabel(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>,
  locale: AppLocale
): string {
  if (block.isRunning) {
    return translateMessage(locale, 'commandTool.statusRunning')
  }

  if (block.error) {
    return translateMessage(locale, 'commandTool.statusFailed')
  }

  if (result?.backgroundProcess) {
    return translateMessage(locale, 'commandTool.statusBackground')
  }

  if (result?.timedOut) {
    return translateMessage(locale, 'commandTool.statusTimedOut')
  }

  return translateMessage(locale, 'commandTool.statusCompleted')
}

export function getStatusTone(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>
): 'running' | 'success' | 'error' | 'warning' {
  if (block.isRunning) {
    return 'running'
  }

  if (block.error) {
    return 'error'
  }

  if (result?.timedOut) {
    return 'warning'
  }

  return 'success'
}

export function getStatusIcon(
  block: ToolCallBlock,
  result: Nullable<WorkspaceCommandResult>
): ReactElement {
  if (block.isRunning) {
    return <span className={styles.runningStatusDot} aria-hidden="true" />
  }

  if (block.error) {
    return <WarningCircleIcon size={13} weight="fill" />
  }

  if (result?.timedOut) {
    return <ClockCountdownIcon size={13} weight="fill" />
  }

  return <CheckCircleIcon size={13} weight="fill" />
}

export function inferCommandPurpose(
  command: string,
  locale: AppLocale,
  verification?: LooseOptional<WorkspaceVerificationSummary>,
  backgroundProcess?: LooseOptional<WorkspaceBackgroundProcessInfo>
): string {
  if (backgroundProcess?.reason) {
    return backgroundProcess.reason
  }

  switch (verification?.kind) {
    case 'typecheck':
      return translateMessage(locale, 'commandTool.purposeTypecheck')
    case 'lint':
      return translateMessage(locale, 'commandTool.purposeLint')
    case 'test':
      return translateMessage(locale, 'commandTool.purposeTest')
    case 'build':
      return translateMessage(locale, 'commandTool.purposeBuild')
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
        return translateMessage(locale, 'commandTool.purposeGitStatus')
      case 'diff':
        return translateMessage(locale, 'commandTool.purposeGitDiff')
      case 'add':
        return translateMessage(locale, 'commandTool.purposeGitAdd')
      case 'commit':
        return translateMessage(locale, 'commandTool.purposeGitCommit')
      case 'checkout':
      case 'switch':
        return translateMessage(locale, 'commandTool.purposeGitSwitch')
      default:
        return translateMessage(locale, 'commandTool.purposeGitGeneric')
    }
  }

  if (first === 'npm' || first === 'pnpm' || first === 'yarn' || first === 'bun') {
    const scriptName = second === 'run' ? third : second

    switch (scriptName) {
      case 'install':
      case 'i':
      case 'add':
        return translateMessage(locale, 'commandTool.purposeInstallDeps')
      case 'dev':
        return translateMessage(locale, 'commandTool.purposeStartDev')
      case 'start':
      case 'serve':
      case 'preview':
        return translateMessage(locale, 'commandTool.purposeStartLocal')
      case 'build':
        return translateMessage(locale, 'commandTool.purposeBuild')
      case 'test':
        return translateMessage(locale, 'commandTool.purposeTest')
      case 'lint':
        return translateMessage(locale, 'commandTool.purposeLintGeneric')
      case 'typecheck':
        return translateMessage(locale, 'commandTool.purposeTypecheckGeneric')
    }
  }

  if (first === 'python' || first === 'python3' || first === 'uv') {
    return translateMessage(locale, 'commandTool.purposePython')
  }

  if (first === 'rg' || first === 'find' || first === 'ls' || first === 'cat' || first === 'sed') {
    return translateMessage(locale, 'commandTool.purposeInspectFiles')
  }

  return translateMessage(locale, 'commandTool.purposeShell')
}

export function summarizeOutput(
  result: Nullable<WorkspaceCommandResult>,
  locale: AppLocale
): Nullable<string> {
  if (!result) {
    return null
  }

  if (result.backgroundProcess) {
    const portDetail = result.backgroundProcess.ports.length
      ? ` ${translateMessage(locale, 'commandTool.backgroundPorts', {
          ports: result.backgroundProcess.ports.join(', '),
        })}`
      : ''
    return `${translateMessage(locale, 'commandTool.backgroundStarted')}${portDetail}`.trim()
  }

  if (result.timedOut) {
    return translateMessage(locale, 'commandTool.timedOut')
  }

  if (result.success) {
    return translateMessage(locale, 'commandTool.finished')
  }

  return null
}
