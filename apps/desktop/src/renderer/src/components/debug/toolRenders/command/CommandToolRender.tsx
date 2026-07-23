import React, { memo, useCallback, useEffect, useState } from 'react'
import { SpinnerGapIcon, StopIcon, TerminalWindowIcon } from '@phosphor-icons/react'
import { isRecord } from '@utils'

import { isBoolean, isNonBlankString, isNumber, isPresent, isString, optionalWhen,toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { ToolCallBlock, WorkspaceCommandResult } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'
import { CompactToolRow } from '@velaros/ui/product/layout/CompactToolRow'
import { ToolDisclosureCard } from '@velaros/ui/product/layout/ToolDisclosureCard'

import { useChatToolRenderCapabilities } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { truncateLocalizedCommandOutput } from '@utils/tool/toolDisplay.utils'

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

function isWorkspaceCommandResult(value: unknown): value is WorkspaceCommandResult {
  if (!isRecord(value)) return false

  return (
    isString(value.command) &&
    isString(value.cwd) &&
    (isNumber(value.exitCode) || !isPresent(value.exitCode)) &&
    (isString(value.signal) || !isPresent(value.signal)) &&
    isString(value.stdout) &&
    isString(value.stderr) &&
    isNumber(value.durationMs) &&
    isBoolean(value.timedOut) &&
    isBoolean(value.truncated) &&
    isBoolean(value.success) &&
    isRecord(value.verification)
  )
}

const CommandToolRender = memo(
  ({
    block,
    compact = false,
    sessionId,
    formatPathForDisplay,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
    const capabilities = useChatToolRenderCapabilities()
    const [isTerminatingBackgroundTask, setIsTerminatingBackgroundTask] = useState(false)
    const [backgroundTaskTerminated, setBackgroundTaskTerminated] = useState(false)
    const args = normalizeArgs(block.args)
    const result: Nullable<WorkspaceCommandResult> = isWorkspaceCommandResult(block.result)
      ? block.result
      : null
    const command = result?.command ?? args.command ?? ''
    const cwd = toNullable(result?.cwd ?? args.cwd)
    const tone = getStatusTone(block, result)
    const purpose = inferCommandPurpose(
      command,
      locale,
      result?.verification,
      (toNullable(result?.backgroundProcess))
    )
    const summary = block.error ?? summarizeOutput(result, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const stdout = result?.stdout ? truncateLocalizedCommandOutput(result.stdout, locale) : ''
    const stderr = result?.stderr ? truncateLocalizedCommandOutput(result.stderr, locale) : ''
    const backgroundProcess = (toNullable(result?.backgroundProcess))
    const backgroundTaskId = toNullable(backgroundProcess?.taskId)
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
    const terminateBackgroundTask = capabilities.terminateBackgroundTask
    const canTerminateBackgroundTask = !!(
      sessionId &&
      backgroundProcess?.taskId &&
      terminateBackgroundTask
    )
    const handleTerminateBackgroundTask = useCallback(async (): Promise<void> => {
      if (!sessionId || !backgroundProcess?.taskId || !terminateBackgroundTask) return

      setIsTerminatingBackgroundTask(true)

      try {
        const termination = Result.unwrap(
          await terminateBackgroundTask(sessionId, backgroundProcess.taskId)
        )
        setBackgroundTaskTerminated(true)
        messageLatest.current.open({
          title: tLatest.current('commandTool.terminateBackgroundSuccess'),
          description: termination.message,
          tone: 'success',
        })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('commandTool.terminateBackgroundErrorTitle'),
          description:
            appError.message.trim() ||
            tLatest.current('commandTool.terminateBackgroundErrorFallback'),
          tone: 'error',
          showClose: true,
        })
      } finally {
        setIsTerminatingBackgroundTask(false)
      }
    }, [
      backgroundProcess?.taskId,
      messageLatest,
      sessionId,
      terminateBackgroundTask,
      tLatest,
    ])
    const compactLine = [purpose.trim().replace(/[。.]$/, ''), displayCommand, summary]
      .filter((value): value is string => isNonBlankString(value))
      .join(' · ')
    const terminateBackgroundButtonLabel = backgroundTaskTerminated
      ? t('commandTool.terminateBackgroundDone')
      : isTerminatingBackgroundTask
        ? t('commandTool.terminateBackgroundPending')
        : t('commandTool.terminateBackground')
    const cardMeta = (
      <span className={styles.cardHeaderMeta}>
        {canTerminateBackgroundTask && (
          <button
            type="button"
            className={styles.headerTerminateButton}
            disabled={isTerminatingBackgroundTask || backgroundTaskTerminated}
            aria-label={terminateBackgroundButtonLabel}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              void handleTerminateBackgroundTask()
            }}
          >
            {isTerminatingBackgroundTask ? (
              <SpinnerGapIcon size={13} className={styles.spinIcon} />
            ) : (
              <StopIcon size={13} />
            )}
            <span>{terminateBackgroundButtonLabel}</span>
          </button>
        )}
        <Text className={cx('statusBadge', tone)}>{getStatusLabel(block, result, locale)}</Text>
      </span>
    )

    useEffect(() => {
      setBackgroundTaskTerminated(false)
    }, [backgroundTaskId])

    if (compact) return (
        <CompactToolRow
          tone={tone}
          icon={<TerminalWindowIcon size={12} />}
          label={getToolDisplayName(block.toolName, locale)}
          detail={compactLine}
          detailTitle={compactLine}
          count={statusLabel}
          actionLayout="overlay"
          action={
            optionalWhen(command, ((
              <CopyButton
                value={command}
                label={t('chat.commandCopy')}
                copiedLabel={t('chat.codeBlockCopied')}
              />
            )))
          }
        />
      )

    return (
      <ToolDisclosureCard
        statusTone={tone}
        defaultOpen={false}
        statusIcon={getStatusIcon(block, result)}
        leadingIcon={<TerminalWindowIcon size={12} className={styles.terminalIcon} />}
        title={getToolDisplayName(block.toolName, locale)}
        meta={cardMeta}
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
          onTerminateBackgroundTask={optionalWhen(canTerminateBackgroundTask, handleTerminateBackgroundTask)}
          isTerminatingBackgroundTask={isTerminatingBackgroundTask}
          backgroundTaskTerminated={backgroundTaskTerminated}
        />
      </ToolDisclosureCard>
    )
  }
)

CommandToolRender.displayName = 'CommandToolRender'

export { CommandToolRender }
