import React, { memo } from 'react'
import { TerminalWindowIcon } from '@phosphor-icons/react'
import { isRecord, StyleUtils } from '@utils'

import { Paragraph, Stack, Text } from '@velaros/ui-foundation'
import { CompactToolRow, CopyButton, ToolDisclosureCard } from '@velaros/ui-velar'

import type { ToolCallBlock, WorkspaceCommandResult } from '@shared/types'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { truncateLocalizedCommandOutput } from '@utils/tool/toolDisplay.utils'
import { useI18n } from '@/i18n'

import {
  getStatusIcon,
  getStatusLabel,
  getStatusTone,
  inferCommandPurpose,
  normalizeArgs,
  summarizeOutput,
} from './commandToolRender.shared'
import { CommandToolRenderDetails } from './CommandToolRenderDetails'

import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'

const cx = StyleUtils.bindCx(styles)

const CommandToolRender = memo(
  ({
    block,
    compact = false,
    formatPathForDisplay,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale, t } = useI18n()
    const args = normalizeArgs(block.args)
    const result = isRecord(block.result)
      ? (block.result as unknown as WorkspaceCommandResult)
      : null
    const command = result?.command ?? args.command ?? ''
    const cwd = (<T,>(value: T) => (isPresent(value) ? value : null))(result?.cwd ?? args.cwd)
    const tone = getStatusTone(block, result)
    const purpose = inferCommandPurpose(
      command,
      locale,
      result?.verification,
      (isPresent(result?.backgroundProcess) ? result?.backgroundProcess : null)
    )
    const summary = block.error ?? summarizeOutput(result, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const stdout = result?.stdout ? truncateLocalizedCommandOutput(result.stdout, locale) : ''
    const stderr = result?.stderr ? truncateLocalizedCommandOutput(result.stderr, locale) : ''
    const backgroundProcess = (isPresent(result?.backgroundProcess) ? result?.backgroundProcess : null)
    const displayCommand = command && formatPathForDisplay ? formatPathForDisplay(command) : command
    const displayCwd = cwd && formatPathForDisplay ? formatPathForDisplay(cwd) : cwd
    const displayBackgroundProcess =
      backgroundProcess && formatPathForDisplay
        ? {
            ...backgroundProcess,
            logPath: backgroundProcess.logPath
              ? formatPathForDisplay(backgroundProcess.logPath)
              : backgroundProcess.logPath,
          }
        : backgroundProcess
    const compactLine = [purpose.trim().replace(/[。.]$/, ''), displayCommand, summary]
      .filter((value): value is string => typeof value === 'string' && !value.isBlank)
      .join(' · ')

    if (compact) {
      return (
        <CompactToolRow
          tone={tone}
          icon={<TerminalWindowIcon size={12} />}
          label={getToolDisplayName(block.toolName, locale)}
          detail={compactLine}
          detailTitle={compactLine}
          count={statusLabel}
          actionLayout="overlay"
          action={
            command ? (
              <CopyButton
                value={command}
                label={t('chat.commandCopy')}
                copiedLabel={t('chat.codeBlockCopied')}
              />
            ) : undefined
          }
        />
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={tone}
        defaultOpen={false}
        statusIcon={getStatusIcon(block, result)}
        leadingIcon={<TerminalWindowIcon size={12} className={styles.terminalIcon} />}
        title={getToolDisplayName(block.toolName, locale)}
        meta={
          <Text className={cx('statusBadge', tone)}>{getStatusLabel(block, result, locale)}</Text>
        }
        subtitle={
          <Stack gap="xs">
            <Paragraph spacing="none" className={styles.purpose}>
              {purpose}
            </Paragraph>
            {!!displayCommand && <code className={styles.commandLine}>{displayCommand}</code>}
          </Stack>
        }
      >
        <CommandToolRenderDetails
          block={block}
          cwd={displayCwd}
          result={result}
          backgroundProcess={displayBackgroundProcess}
          stdout={stdout}
          stderr={stderr}
          locale={locale}
        />
      </ToolDisclosureCard>
    )
  }
)

CommandToolRender.displayName = 'CommandToolRender'

export { CommandToolRender }
