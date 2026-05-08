import React, { memo } from 'react'
import { CheckCircleIcon, WarningCircleIcon, WrenchIcon, XCircleIcon } from '@phosphor-icons/react'
import type { AppLocale, ToolCallBlock, WorkspaceCommandResult } from '@shared/types'
import { CompactToolRow, Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n, type MessageKey } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style/style.utils'
import { getToolStatusLabel } from '@/utils/tool/toolCallSummary.utils'
import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'
import { formatPayload, truncateDisplay } from '../command/commandToolRender.shared'

const cx = StyleUtils.bindCx(styles)
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface InstallToolResult {
  suggested?: boolean
  available?: boolean
  approved?: boolean
  installed?: boolean
  command?: string
  label?: string
  installCommand?: string
  reason?: string
  rejectionMessage?: string | null
  path?: string | null
  message?: string
  error?: string
  commandResult?: WorkspaceCommandResult | null
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' ? value : undefined
}

function readBoolean(record: Record<string, unknown> | null, key: string): boolean | undefined {
  const value = record?.[key]
  return typeof value === 'boolean' ? value : undefined
}

function isWorkspaceCommandResult(value: unknown): value is WorkspaceCommandResult {
  const record = readRecord(value)
  return (
    !!record &&
    typeof record.command === 'string' &&
    typeof record.stdout === 'string' &&
    typeof record.stderr === 'string'
  )
}

function readInstallResult(value: unknown): InstallToolResult | null {
  const record = readRecord(value)
  if (!record) {
    return null
  }

  const commandResult = isWorkspaceCommandResult(record.commandResult) ? record.commandResult : null

  return {
    suggested: readBoolean(record, 'suggested'),
    available: readBoolean(record, 'available'),
    approved: readBoolean(record, 'approved'),
    installed: readBoolean(record, 'installed'),
    command: readString(record, 'command'),
    label: readString(record, 'label'),
    installCommand: readString(record, 'installCommand'),
    reason: readString(record, 'reason'),
    rejectionMessage: readString(record, 'rejectionMessage') ?? null,
    path: readString(record, 'path') ?? null,
    message: readString(record, 'message'),
    error: readString(record, 'error'),
    commandResult,
  }
}

function getStatus(
  block: ToolCallBlock,
  result: InstallToolResult | null,
  t: Translate
): { tone: 'running' | 'success' | 'warning' | 'error'; label: string; summary: string } {
  const toolLabel = result?.label ?? result?.command ?? t('systemToolInstall.defaultTool')

  if (block.isRunning) {
    return {
      tone: 'running',
      label: t('systemToolInstall.awaitingOrInstalling'),
      summary: t('systemToolInstall.awaitingOrInstallingSummary'),
    }
  }

  if (block.error || result?.error) {
    return {
      tone: 'error',
      label: t('systemToolInstall.installFailed'),
      summary: block.error ?? result?.error ?? '',
    }
  }

  if (result?.available) {
    return {
      tone: 'success',
      label: t('systemToolInstall.alreadyAvailable'),
      summary: t('systemToolInstall.availableSummary', {
        command: result.command ?? toolLabel,
      }),
    }
  }

  if (result?.approved === false) {
    const rejectionMessage = result.rejectionMessage?.trim()

    return {
      tone: 'warning',
      label: t('systemToolInstall.rejected'),
      summary: rejectionMessage
        ? t('systemToolInstall.rejectedWithReason', { reason: rejectionMessage })
        : t('systemToolInstall.rejectedFallback'),
    }
  }

  if (result?.installed) {
    return {
      tone: 'success',
      label: t('systemToolInstall.installed'),
      summary: t('systemToolInstall.installedSummary', { label: toolLabel }),
    }
  }

  if (result?.approved) {
    return {
      tone: 'error',
      label: t('systemToolInstall.notCompleted'),
      summary: t('systemToolInstall.commandStillMissingDescription', { label: toolLabel }),
    }
  }

  if (result?.suggested === false && result.available === false) {
    return {
      tone: 'warning',
      label: t('systemToolInstall.notCompleted'),
      summary: result.label
        ? t('systemToolInstall.noInstallCommandSummary', { label: result.label })
        : t('systemToolInstall.noAutomaticSuggestionSummary', {
            command: result.command ?? toolLabel,
          }),
    }
  }

  return {
    tone: 'warning',
    label: t('systemToolInstall.notCompleted'),
    summary: result?.message ?? '',
  }
}

function getStatusIcon(block: ToolCallBlock, result: InstallToolResult | null): React.ReactElement {
  if (block.isRunning) {
    return <span className={styles.runningStatusDot} aria-hidden="true" />
  }

  if (block.error || result?.error || (result?.approved && !result.installed)) {
    return <XCircleIcon size={13} weight="fill" />
  }

  if (result?.approved === false) {
    return <WarningCircleIcon size={13} weight="fill" />
  }

  return <CheckCircleIcon size={13} weight="fill" />
}

const SystemToolInstallToolRender = memo(
  ({ block, compact = false }: { block: ToolCallBlock; compact?: boolean }): React.ReactElement => {
    const { locale, t } = useI18n()
    const result = readInstallResult(block.result)
    const args = readRecord(block.args)
    const label = result?.label ?? readString(args, 'command') ?? t('systemToolInstall.defaultTool')
    const command = result?.command ?? readString(args, 'command') ?? ''
    const reason = result?.reason ?? readString(args, 'reason') ?? ''
    const installCommand = result?.installCommand ?? ''
    const commandResult = result?.commandResult ?? null
    const status = getStatus(block, result, t)
    const compactLine = [label, installCommand || command, status.summary]
      .filter((value): value is string => typeof value === 'string' && !value.isBlank)
      .join(' · ')

    if (compact) {
      return (
        <CompactToolRow
          tone={status.tone}
          icon={<WrenchIcon size={12} />}
          label={t('systemToolInstall.compactLabel')}
          detail={compactLine}
          detailTitle={compactLine}
          count={getToolStatusLabel(block, locale)}
        />
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={status.tone}
        defaultOpen={false}
        statusIcon={getStatusIcon(block, result)}
        leadingIcon={<WrenchIcon size={12} className={styles.terminalIcon} />}
        title={t('systemToolInstall.requestTitle')}
        meta={<span className={cx('statusBadge', status.tone)}>{status.label}</span>}
        subtitle={
          <Stack gap="xs">
            <p className={styles.purpose}>
              {label}
              {reason ? ` · ${reason}` : ''}
            </p>
            {!!installCommand && <code className={styles.commandLine}>{installCommand}</code>}
          </Stack>
        }
      >
        <Stack className={styles.sections} gap="sm">
          <div className={styles.metaGrid}>
            {!!command && (
              <div className={styles.metaItem}>
                <p className={styles.metaLabel}>{t('systemToolInstall.command')}</p>
                <p className={styles.metaValue}>{command}</p>
              </div>
            )}
            {!!result?.path && (
              <div className={styles.metaItem}>
                <p className={styles.metaLabel}>{t('systemToolInstall.path')}</p>
                <p className={styles.metaValue} title={result.path}>
                  {result.path}
                </p>
              </div>
            )}
            {!!commandResult && (
              <div className={styles.metaItem}>
                <p className={styles.metaLabel}>{t('systemToolInstall.installResult')}</p>
                <p className={styles.metaValue}>
                  {t('systemToolInstall.installResultSummary', {
                    exitCode: commandResult.exitCode ?? '-',
                    durationMs: commandResult.durationMs,
                  })}
                </p>
              </div>
            )}
          </div>

          {!!status.summary && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{t('systemToolInstall.result')}</p>
              <pre className={styles.code}>{status.summary}</pre>
            </Stack>
          )}

          {!!commandResult?.stdout && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>stdout</p>
              <pre className={styles.code}>{truncateDisplay(commandResult.stdout, locale)}</pre>
            </Stack>
          )}

          {!!commandResult?.stderr && (
            <Stack className={styles.section} gap="xs">
              <p className={cx('sectionLabel', 'errorLabel')}>stderr</p>
              <pre className={cx('code', 'errorCode')}>
                {truncateDisplay(commandResult.stderr, locale)}
              </pre>
            </Stack>
          )}

          {!!block.error && (
            <Stack className={styles.section} gap="xs">
              <p className={cx('sectionLabel', 'errorLabel')}>{t('systemToolInstall.error')}</p>
              <pre className={cx('code', 'errorCode')}>
                {truncateDisplay(block.error, locale, 2400)}
              </pre>
            </Stack>
          )}

          {!!commandResult && !commandResult.stdout && !commandResult.stderr && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{t('systemToolInstall.commandDetails')}</p>
              <pre className={styles.code}>
                {truncateDisplay(formatPayload(commandResult), locale, 2400)}
              </pre>
            </Stack>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

SystemToolInstallToolRender.displayName = 'SystemToolInstallToolRender'

ToolRenderRegistry.register('suggest_system_tool_install', SystemToolInstallToolRender)

export { SystemToolInstallToolRender }
