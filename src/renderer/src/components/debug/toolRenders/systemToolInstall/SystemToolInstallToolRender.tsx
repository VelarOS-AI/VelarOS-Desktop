import React, { memo } from 'react'
import { CheckCircleIcon, WarningCircleIcon, WrenchIcon, XCircleIcon } from '@phosphor-icons/react'
import type { AppLocale, ToolCallBlock, WorkspaceCommandResult } from '@shared/types'
import { CompactToolRow, Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/CommandToolRender.module.css'
import { formatPayload, truncateDisplay } from '../command/commandToolRender.shared'

const cx = StyleUtils.bindCx(styles)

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
  locale: AppLocale
): { tone: 'running' | 'success' | 'warning' | 'error'; label: string; summary: string } {
  const isChinese = locale === 'zh-CN'

  if (block.isRunning) {
    return {
      tone: 'running',
      label: isChinese ? '等待确认或安装中' : 'Awaiting or installing',
      summary: isChinese
        ? '同意后会直接执行安装命令'
        : 'Approving runs the install command directly',
    }
  }

  if (block.error || result?.error) {
    return {
      tone: 'error',
      label: isChinese ? '安装失败' : 'Install failed',
      summary: block.error ?? result?.error ?? '',
    }
  }

  if (result?.available) {
    return {
      tone: 'success',
      label: isChinese ? '已可用' : 'Already available',
      summary: result.message ?? '',
    }
  }

  if (result?.approved === false) {
    return {
      tone: 'warning',
      label: isChinese ? '用户已拒绝' : 'Rejected',
      summary:
        result.message ??
        (isChinese ? '模型会判断是否存在替代方案' : 'The model will look for alternatives'),
    }
  }

  if (result?.installed) {
    return {
      tone: 'success',
      label: isChinese ? '已安装' : 'Installed',
      summary: result.message ?? '',
    }
  }

  return {
    tone: result?.approved ? 'error' : 'warning',
    label: isChinese ? '未完成' : 'Not completed',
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
    const { locale } = useI18n()
    const isChinese = locale === 'zh-CN'
    const result = readInstallResult(block.result)
    const args = readRecord(block.args)
    const label = result?.label ?? readString(args, 'command') ?? (isChinese ? '系统工具' : 'tool')
    const command = result?.command ?? readString(args, 'command') ?? ''
    const reason = result?.reason ?? readString(args, 'reason') ?? ''
    const installCommand = result?.installCommand ?? ''
    const commandResult = result?.commandResult ?? null
    const status = getStatus(block, result, locale)
    const compactLine = [label, installCommand || command, status.summary]
      .filter((value): value is string => typeof value === 'string' && !value.isBlank)
      .join(' · ')

    if (compact) {
      return (
        <CompactToolRow
          tone={status.tone}
          icon={<WrenchIcon size={12} />}
          label={isChinese ? '安装申请' : 'Install request'}
          detail={compactLine}
          detailTitle={compactLine}
        />
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={status.tone}
        defaultOpen={false}
        statusIcon={getStatusIcon(block, result)}
        leadingIcon={<WrenchIcon size={12} className={styles.terminalIcon} />}
        title={isChinese ? '系统工具安装申请' : 'System tool install request'}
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
                <p className={styles.metaLabel}>{isChinese ? '命令' : 'Command'}</p>
                <p className={styles.metaValue}>{command}</p>
              </div>
            )}
            {!!result?.path && (
              <div className={styles.metaItem}>
                <p className={styles.metaLabel}>{isChinese ? '路径' : 'Path'}</p>
                <p className={styles.metaValue} title={result.path}>
                  {result.path}
                </p>
              </div>
            )}
            {!!commandResult && (
              <div className={styles.metaItem}>
                <p className={styles.metaLabel}>{isChinese ? '安装命令结果' : 'Install result'}</p>
                <p className={styles.metaValue}>
                  {isChinese
                    ? `退出码 ${commandResult.exitCode ?? '-'}，耗时 ${commandResult.durationMs}ms`
                    : `exit ${commandResult.exitCode ?? '-'}, ${commandResult.durationMs}ms`}
                </p>
              </div>
            )}
          </div>

          {!!status.summary && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{isChinese ? '结果' : 'Result'}</p>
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
              <p className={cx('sectionLabel', 'errorLabel')}>{isChinese ? '错误' : 'Error'}</p>
              <pre className={cx('code', 'errorCode')}>
                {truncateDisplay(block.error, locale, 2400)}
              </pre>
            </Stack>
          )}

          {!!commandResult && !commandResult.stdout && !commandResult.stderr && (
            <Stack className={styles.section} gap="xs">
              <p className={styles.sectionLabel}>{isChinese ? '命令详情' : 'Command details'}</p>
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
