import React, { memo } from 'react'
import { CheckCircleIcon, WarningCircleIcon, WrenchIcon, XCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Paragraph, Stack, Text } from '@velaros/ui-foundation'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'

import type { ToolCallBlock, WorkspaceCommandResult } from '@shared/types'
import { getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { formatUnknownPayload, truncateLocalizedCommandOutput } from '@utils/tool/toolDisplay.utils'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'

const cx = StyleUtils.bindCx(styles)
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface InstallToolResult {
  suggested?: LooseOptional<boolean>
  available?: LooseOptional<boolean>
  approved?: LooseOptional<boolean>
  installed?: LooseOptional<boolean>
  command?: LooseOptional<string>
  label?: LooseOptional<string>
  installCommand?: LooseOptional<string>
  reason?: LooseOptional<string>
  rejectionMessage?: LooseOptional<string>
  path?: LooseOptional<string>
  message?: LooseOptional<string>
  error?: LooseOptional<string>
  commandResult?: LooseOptional<WorkspaceCommandResult>
}

function readRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: LooseOptional<Record<string, unknown>>, key: string): LooseOptional<string> {
  const value = record?.[key]
  return typeof value === 'string' ? value : undefined
}

function readBoolean(record: LooseOptional<Record<string, unknown>>, key: string): LooseOptional<boolean> {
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

function readInstallResult(value: unknown): Nullable<InstallToolResult> {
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
    rejectionMessage: (<T,>(value: T) => (isPresent(value) ? value : null))(readString(record, 'rejectionMessage')),
    path: (<T,>(value: T) => (isPresent(value) ? value : null))(readString(record, 'path')),
    message: readString(record, 'message'),
    error: readString(record, 'error'),
    commandResult,
  }
}

function getStatus(
  block: ToolCallBlock,
  result: Nullable<InstallToolResult>,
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

function getStatusIcon(block: ToolCallBlock, result: Nullable<InstallToolResult>): React.ReactElement {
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
    const commandResult = (isPresent(result?.commandResult) ? result?.commandResult : null)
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
        meta={<Text className={cx('statusBadge', status.tone)}>{status.label}</Text>}
        subtitle={
          <Stack gap="xs">
            <Paragraph spacing="none" className={styles.purpose}>
              {label}
              {reason ? ` · ${reason}` : ''}
            </Paragraph>
            {!!installCommand && <code className={styles.commandLine}>{installCommand}</code>}
          </Stack>
        }
      >
        <Stack className={styles.sections} gap="sm">
          <div className={styles.metaGrid}>
            {!!command && (
              <div className={styles.metaItem}>
                <Paragraph spacing="none" className={styles.metaLabel}>
                  {t('systemToolInstall.command')}
                </Paragraph>
                <Paragraph spacing="none" className={styles.metaValue}>
                  {command}
                </Paragraph>
              </div>
            )}
            {!!result?.path && (
              <div className={styles.metaItem}>
                <Paragraph spacing="none" className={styles.metaLabel}>
                  {t('systemToolInstall.path')}
                </Paragraph>
                <Paragraph spacing="none" className={styles.metaValue} title={result.path}>
                  {result.path}
                </Paragraph>
              </div>
            )}
            {!!commandResult && (
              <div className={styles.metaItem}>
                <Paragraph spacing="none" className={styles.metaLabel}>
                  {t('systemToolInstall.installResult')}
                </Paragraph>
                <Paragraph spacing="none" className={styles.metaValue}>
                  {t('systemToolInstall.installResultSummary', {
                    exitCode: commandResult.exitCode ?? '-',
                    durationMs: commandResult.durationMs,
                  })}
                </Paragraph>
              </div>
            )}
          </div>

          {!!status.summary && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={styles.sectionLabel}>
                {t('systemToolInstall.result')}
              </Paragraph>
              <pre className={styles.code}>{status.summary}</pre>
            </Stack>
          )}

          {!!commandResult?.stdout && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={styles.sectionLabel}>
                stdout
              </Paragraph>
              <pre className={styles.code}>
                {truncateLocalizedCommandOutput(commandResult.stdout, locale)}
              </pre>
            </Stack>
          )}

          {!!commandResult?.stderr && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={cx('sectionLabel', 'errorLabel')}>
                stderr
              </Paragraph>
              <pre className={cx('code', 'errorCode')}>
                {truncateLocalizedCommandOutput(commandResult.stderr, locale)}
              </pre>
            </Stack>
          )}

          {!!block.error && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={cx('sectionLabel', 'errorLabel')}>
                {t('systemToolInstall.error')}
              </Paragraph>
              <pre className={cx('code', 'errorCode')}>
                {truncateLocalizedCommandOutput(block.error, locale, 2400)}
              </pre>
            </Stack>
          )}

          {!!commandResult && !commandResult.stdout && !commandResult.stderr && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={styles.sectionLabel}>
                {t('systemToolInstall.commandDetails')}
              </Paragraph>
              <pre className={styles.code}>
                {truncateLocalizedCommandOutput(formatUnknownPayload(commandResult), locale, 2400)}
              </pre>
            </Stack>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

SystemToolInstallToolRender.displayName = 'SystemToolInstallToolRender'

export { SystemToolInstallToolRender }
