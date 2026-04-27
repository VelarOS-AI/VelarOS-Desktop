import React, { memo } from 'react'
import { TerminalWindowIcon } from '@phosphor-icons/react'
import type { ToolCallBlock } from '@shared/types'
import { CommandToolNames } from '@shared/constants/toolRendering'
import { Stack, ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/CommandToolRender.module.css'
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
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
  }): React.ReactElement => {
    const { locale } = useI18n()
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
    const stdout = result?.stdout ? truncateDisplay(result.stdout, locale) : ''
    const stderr = result?.stderr ? truncateDisplay(result.stderr, locale) : ''
    const backgroundProcess = result?.backgroundProcess ?? null
    const compactLine = [purpose.trim().replace(/[。.]$/, ''), command, summary]
      .filter((value): value is string => typeof value === 'string' && !value.isBlank)
      .join(' · ')

    if (compact) {
      return (
        <div className={cx('root', tone, 'compactRoot')}>
          <div className={styles.compactHeader}>
            <TerminalWindowIcon size={12} className={styles.terminalIcon} />
            <span className={styles.compactLabel}>
              {getCommandScopeLabel(block.toolName, locale)}
            </span>
            <p className={styles.compactLine} title={compactLine}>
              {compactLine}
            </p>
          </div>
        </div>
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={tone}
        defaultOpen={block.isRunning || !!block.error}
        statusIcon={getStatusIcon(block, result)}
        leadingIcon={<TerminalWindowIcon size={12} className={styles.terminalIcon} />}
        title={getCommandScopeLabel(block.toolName, locale)}
        meta={
          <span className={cx('statusBadge', tone)}>{getStatusLabel(block, result, locale)}</span>
        }
        subtitle={
          <Stack gap="xs">
            <p className={styles.purpose}>{purpose}</p>
            {!!command && <code className={styles.commandLine}>{command}</code>}
          </Stack>
        }
      >
        <CommandToolRenderDetails
          block={block}
          cwd={cwd}
          result={result}
          backgroundProcess={backgroundProcess}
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
