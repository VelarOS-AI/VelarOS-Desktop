import React, { memo } from 'react'
import { TerminalWindowIcon } from '@phosphor-icons/react'
import type { ToolCallBlock } from '@shared/types'
import { CommandToolNames } from '@shared/constants/toolRendering'
import { CompactToolRow, CopyButton, Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style/style.utils'
import { getToolStatusLabel } from '@/utils/tool/toolCallSummary.utils'
import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'
import { CommandToolRenderDetails } from './CommandToolRenderDetails'
import {
  getCommandScopeLabel,
  getStatusIcon,
  getStatusLabel,
  getStatusTone,
  inferCommandPurpose,
  isCommandResult,
  normalizeArgs,
  summarizeOutput,
  truncateDisplay,
} from './commandToolRender.shared'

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
    const result = isCommandResult(block.result) ? block.result : null
    const command = result?.command ?? args.command ?? ''
    const cwd = result?.cwd ?? args.cwd ?? null
    const tone = getStatusTone(block, result)
    const purpose = inferCommandPurpose(
      command,
      locale,
      result?.verification,
      result?.backgroundProcess ?? null
    )
    const summary = block.error ?? summarizeOutput(result, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const stdout = result?.stdout ? truncateDisplay(result.stdout, locale) : ''
    const stderr = result?.stderr ? truncateDisplay(result.stderr, locale) : ''
    const backgroundProcess = result?.backgroundProcess ?? null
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
          label={getCommandScopeLabel(block.toolName, locale)}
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
        title={getCommandScopeLabel(block.toolName, locale)}
        meta={
          <span className={cx('statusBadge', tone)}>{getStatusLabel(block, result, locale)}</span>
        }
        subtitle={
          <Stack gap="xs">
            <p className={styles.purpose}>{purpose}</p>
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

CommandToolNames.forEach((toolName) => {
  ToolRenderRegistry.register(toolName, CommandToolRender)
})

export { CommandToolRender }
