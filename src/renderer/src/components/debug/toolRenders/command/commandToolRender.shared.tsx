import type { ReactElement } from 'react'
import {
  CheckCircleIcon,
  ClockCountdownIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type {
  AppLocale,
  ToolCallBlock,
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
  WorkspaceVerificationSummary,
} from '@shared/types'
import type { MessageKey } from '@/i18n'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { getToolDisplayName } from '@/utils/tool/toolCallSummary.utils'
import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'

export interface CommandToolArgs {
  command?: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
}

export function isCommandResult(value: unknown): value is WorkspaceCommandResult {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  )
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

function translate(
  locale: AppLocale,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

export function formatPayload(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function truncateDisplay(text: string, locale: AppLocale, maxChars: number = 6000): string {
  if (text.length <= maxChars) {
    return text
  }

  return `${text.slice(0, maxChars)}\n\n... [${translate(locale, 'commandTool.truncated', {
    length: text.length,
  })}]`
}

export function getCommandScopeLabel(toolName: string, locale: AppLocale): string {
  return getToolDisplayName(toolName, locale)
}

export function getStatusLabel(
  block: ToolCallBlock,
  result: WorkspaceCommandResult | null,
  locale: AppLocale
): string {
  if (block.isRunning) {
    return translate(locale, 'commandTool.statusRunning')
  }

  if (block.error) {
    return translate(locale, 'commandTool.statusFailed')
  }

  if (result?.backgroundProcess) {
    return translate(locale, 'commandTool.statusBackground')
  }

  if (result?.timedOut) {
    return translate(locale, 'commandTool.statusTimedOut')
  }

  return translate(locale, 'commandTool.statusCompleted')
}

export function getStatusTone(
  block: ToolCallBlock,
  result: WorkspaceCommandResult | null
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
  result: WorkspaceCommandResult | null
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
  verification?: WorkspaceVerificationSummary | null,
  backgroundProcess?: WorkspaceBackgroundProcessInfo | null
): string {
  if (backgroundProcess?.reason) {
    return backgroundProcess.reason
  }

  switch (verification?.kind) {
    case 'typecheck':
      return translate(locale, 'commandTool.purposeTypecheck')
    case 'lint':
      return translate(locale, 'commandTool.purposeLint')
    case 'test':
      return translate(locale, 'commandTool.purposeTest')
    case 'build':
      return translate(locale, 'commandTool.purposeBuild')
  }

  const tokens = command.trim().split(/\s+/).filter(Boolean)
  const first = tokens[0]?.toLowerCase() ?? ''
  const second = tokens[1]?.toLowerCase() ?? ''
  const third = tokens[2]?.toLowerCase() ?? ''

  if (first === 'git') {
    switch (second) {
      case 'status':
        return translate(locale, 'commandTool.purposeGitStatus')
      case 'diff':
        return translate(locale, 'commandTool.purposeGitDiff')
      case 'add':
        return translate(locale, 'commandTool.purposeGitAdd')
      case 'commit':
        return translate(locale, 'commandTool.purposeGitCommit')
      case 'checkout':
      case 'switch':
        return translate(locale, 'commandTool.purposeGitSwitch')
      default:
        return translate(locale, 'commandTool.purposeGitGeneric')
    }
  }

  if (first === 'npm' || first === 'pnpm' || first === 'yarn' || first === 'bun') {
    const scriptName = second === 'run' ? third : second

    switch (scriptName) {
      case 'install':
      case 'i':
      case 'add':
        return translate(locale, 'commandTool.purposeInstallDeps')
      case 'dev':
        return translate(locale, 'commandTool.purposeStartDev')
      case 'start':
      case 'serve':
      case 'preview':
        return translate(locale, 'commandTool.purposeStartLocal')
      case 'build':
        return translate(locale, 'commandTool.purposeBuild')
      case 'test':
        return translate(locale, 'commandTool.purposeTest')
      case 'lint':
        return translate(locale, 'commandTool.purposeLintGeneric')
      case 'typecheck':
        return translate(locale, 'commandTool.purposeTypecheckGeneric')
    }
  }

  if (first === 'python' || first === 'python3' || first === 'uv') {
    return translate(locale, 'commandTool.purposePython')
  }

  if (first === 'rg' || first === 'find' || first === 'ls' || first === 'cat' || first === 'sed') {
    return translate(locale, 'commandTool.purposeInspectFiles')
  }

  return translate(locale, 'commandTool.purposeShell')
}

export function summarizeOutput(
  result: WorkspaceCommandResult | null,
  locale: AppLocale
): string | null {
  if (!result) {
    return null
  }

  if (result.backgroundProcess) {
    const portDetail = result.backgroundProcess.ports.length
      ? ` ${translate(locale, 'commandTool.backgroundPorts', {
          ports: result.backgroundProcess.ports.join(', '),
        })}`
      : ''
    return `${translate(locale, 'commandTool.backgroundStarted')}${portDetail}`.trim()
  }

  if (result.timedOut) {
    return translate(locale, 'commandTool.timedOut')
  }

  if (result.success) {
    return translate(locale, 'commandTool.finished')
  }

  return null
}
