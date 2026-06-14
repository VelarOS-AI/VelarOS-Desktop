import {
  type CSSProperties,
  memo,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { SpinnerGapIcon, StopIcon, TerminalWindowIcon, XIcon } from '@phosphor-icons/react'
import { isRecord } from '@utils'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  AppLocale,
  ChatMessage,
  SystemBackgroundTaskRecord,
  ToolCallBlock,
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
} from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { ToolDisclosureCard } from '@velaros/ui/product/layout/ToolDisclosureCard'

import { isCommandToolName } from '@shared/constants/toolRendering'
import {
  getStatusIcon,
  getStatusLabel,
  getStatusTone,
  inferCommandPurpose,
  normalizeArgs,
  summarizeOutput,
} from '@components/debug/toolRenders/command/commandToolRender.shared'
import { CommandToolRenderDetails } from '@components/debug/toolRenders/command/CommandToolRenderDetails'
import { useDebugBackgroundTasks } from '@hooks/debug/useDebugBackgroundTasks'
import { useTimerScope } from '@hooks/generic'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'
import { getToolDisplayName } from '@utils/tool/toolCallSummary.utils'
import { truncateLocalizedCommandOutput } from '@utils/tool/toolDisplay.utils'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

const cx = StyleUtils.bindCx(styles)
const DefaultTopBarHostId = 'chat-workspace-stage-topbar-controls'

interface ChatCommandConsoleEntry {
  id: string
  block: ToolCallBlock
  result: Nullable<WorkspaceCommandResult>
  backgroundProcess: Nullable<WorkspaceBackgroundProcessInfo>
  runningBackgroundTask: Nullable<SystemBackgroundTaskRecord>
  command: string
  cwd: Nullable<string>
  isRunning: boolean
}

interface ChatCommandConsoleSurfaceProps {
  messages: ChatMessage[]
  open: boolean
  sessionId: string
  topBarHost?: LooseOptional<HTMLElement>
  topBarHostId?: string
  onOpenChange: (open: boolean) => void
}

function isWorkspaceCommandResult(value: unknown): value is WorkspaceCommandResult {
  if (!isRecord(value)) return false

  return (
    isString(value.command) &&
    (isString(value.cwd) || !isPresent(value.cwd)) &&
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

function collectCommandConsoleEntries(
  messages: ChatMessage[],
  backgroundTasks: SystemBackgroundTaskRecord[]
): ChatCommandConsoleEntry[] {
  const runningTasksById = new Map(
    backgroundTasks
      .filter((task) => task.status === 'running')
      .map((task) => [task.id, task] as const)
  )
  const entries: ChatCommandConsoleEntry[] = []

  for (const message of messages) {
    for (const [blockIndex, block] of message.blocks.entries()) {
      if (block.type !== 'tool-call' || !isCommandToolName(block.toolName)) continue

      const args = normalizeArgs(block.args)
      const result = isWorkspaceCommandResult(block.result) ? block.result : null
      const backgroundProcess = toNullable(result?.backgroundProcess)
      const runningBackgroundTask = backgroundProcess?.taskId
        ? toNullable(runningTasksById.get(backgroundProcess.taskId))
        : null
      const command = result?.command ?? args.command ?? ''
      const cwd = toNullable(result?.cwd ?? args.cwd)

      entries.push({
        id: `${message.id}:${block.toolCallId}:${blockIndex}`,
        block,
        result,
        backgroundProcess,
        runningBackgroundTask,
        command,
        cwd,
        isRunning: !!block.isRunning || !!runningBackgroundTask,
      })
    }
  }

  return entries
}

function getCurrentRunningEntryId(entries: ChatCommandConsoleEntry[]): Nullable<string> {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry?.isRunning) return entry.id
  }

  return null
}

function getStatusBlock(entry: ChatCommandConsoleEntry): ToolCallBlock {
  if (!entry.isRunning || entry.block.isRunning) return entry.block

  return {
    ...entry.block,
    isRunning: true,
  }
}

interface ChatCommandConsoleRowProps {
  active: boolean
  entry: ChatCommandConsoleEntry
  locale: AppLocale
  sessionId: string
  onRunningEntryMount: (element: Nullable<HTMLDivElement>) => void
}

const ChatCommandConsoleRow = memo(function ChatCommandConsoleRow({
  active,
  entry,
  locale,
  sessionId,
  onRunningEntryMount,
}: ChatCommandConsoleRowProps): ReactElement {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [isTerminatingBackgroundTask, setIsTerminatingBackgroundTask] = useState(false)
  const [backgroundTaskTerminated, setBackgroundTaskTerminated] = useState(false)
  const statusBlock = getStatusBlock(entry)
  const tone = getStatusTone(statusBlock, entry.result)
  const displayCommand = entry.command
  const stdout = entry.result?.stdout
    ? truncateLocalizedCommandOutput(entry.result.stdout, locale)
    : ''
  const stderr = entry.result?.stderr
    ? truncateLocalizedCommandOutput(entry.result.stderr, locale)
    : ''
  const purpose = inferCommandPurpose(
    entry.command,
    locale,
    entry.result?.verification,
    entry.backgroundProcess
  )
  const summary = entry.block.error ?? summarizeOutput(entry.result, locale)
  const runningTaskId = toNullable(entry.runningBackgroundTask?.id)
  const canTerminateBackgroundTask = !!runningTaskId && !backgroundTaskTerminated
  const terminateBackgroundButtonLabel = backgroundTaskTerminated
    ? t('commandTool.terminateBackgroundDone')
    : isTerminatingBackgroundTask
      ? t('commandTool.terminateBackgroundPending')
      : t('commandTool.terminateBackground')

  useEffect(() => {
    setBackgroundTaskTerminated(false)
  }, [runningTaskId])

  const handleTerminateBackgroundTask = useCallback(async (): Promise<void> => {
    if (!runningTaskId) return

    setIsTerminatingBackgroundTask(true)

    try {
      const termination = Result.unwrap(
        await rendererIpc.chat.terminateBackgroundTask(sessionId, runningTaskId)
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
  }, [messageLatest, runningTaskId, sessionId, tLatest])

  const cardMeta = (
    <span className={styles.cardMeta}>
      {canTerminateBackgroundTask ? (
        <button
          type="button"
          className={styles.terminateButton}
          disabled={isTerminatingBackgroundTask}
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
      ) : null}
      <Text className={cx('statusBadge', tone)}>
        {getStatusLabel(statusBlock, entry.result, locale)}
      </Text>
    </span>
  )
  const leadingIcon = (
    <span className={styles.leadingIcon} data-running={entry.isRunning ? 'true' : 'false'}>
      {entry.isRunning ? <span className={styles.runningDot} aria-hidden="true" /> : null}
      <TerminalWindowIcon size={13} />
    </span>
  )

  return (
    <div
      ref={optionalWhen(active, onRunningEntryMount)}
      className={styles.commandRow}
      data-active={active ? 'true' : 'false'}
    >
      <ToolDisclosureCard
        className={styles.commandCard}
        statusTone={tone}
        defaultOpen={entry.isRunning}
        statusIcon={getStatusIcon(statusBlock, entry.result)}
        leadingIcon={leadingIcon}
        title={displayCommand || getToolDisplayName(entry.block.toolName, locale)}
        meta={cardMeta}
        subtitle={
          <Stack gap="xs">
            <Paragraph spacing="none" className={styles.purpose}>
              {purpose}
            </Paragraph>
            {summary ? (
              <Paragraph spacing="none" className={styles.summary}>
                {summary}
              </Paragraph>
            ) : null}
          </Stack>
        }
      >
        <CommandToolRenderDetails
          block={statusBlock}
          cwd={entry.cwd}
          result={entry.result}
          backgroundProcess={entry.backgroundProcess}
          stdout={stdout}
          stderr={stderr}
          locale={locale}
          onTerminateBackgroundTask={optionalWhen(
            canTerminateBackgroundTask,
            handleTerminateBackgroundTask
          )}
          isTerminatingBackgroundTask={isTerminatingBackgroundTask}
          backgroundTaskTerminated={backgroundTaskTerminated}
        />
      </ToolDisclosureCard>
    </div>
  )
})

export function ChatCommandConsoleSurface({
  messages,
  open,
  sessionId,
  topBarHost = null,
  topBarHostId = DefaultTopBarHostId,
  onOpenChange,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('ChatCommandConsoleSurface')
  const dragBoundaryRef = useRef<Nullable<HTMLElement>>(null)
  const {
    elementRef: panelRef,
    handleProps: panelHeaderDragProps,
    style: dragStyle,
  } = useDraggableOverlay<HTMLElement>({
    boundaryRef: dragBoundaryRef,
    margin: 12,
  })
  const [resolvedTopBarHost, setResolvedTopBarHost] = useState<Nullable<HTMLElement>>(null)
  const runningEntryRef = useRef<Nullable<HTMLDivElement>>(null)
  const backgroundTasks = useDebugBackgroundTasks(open, sessionId)
  const entries = useMemo(
    () => collectCommandConsoleEntries(messages, backgroundTasks),
    [backgroundTasks, messages]
  )
  const runningEntryId = useMemo(() => getCurrentRunningEntryId(entries), [entries])
  const panelStyle = useMemo<CSSProperties | undefined>(() => {
    if (!dragStyle) return undefined

    return {
      ...dragStyle,
      right: 'auto',
    }
  }, [dragStyle])

  useEffect(() => {
    dragBoundaryRef.current = document.documentElement
  }, [])

  useEffect(() => {
    if (topBarHost) {
      setResolvedTopBarHost(topBarHost)
      return
    }

    setResolvedTopBarHost(document.getElementById(topBarHostId))
  }, [topBarHost, topBarHostId])

  useEffect(() => {
    if (!open || !runningEntryId) return undefined

    const frame = timers.nextFrame(
      () => {
        runningEntryRef.current?.scrollIntoView({ block: 'center' })
      },
      {
        label: 'scroll-running-command',
      }
    )

    return () => {
      frame.cancel()
    }
  }, [entries.length, open, runningEntryId, timers])

  const handleRunningEntryMount = useCallback((element: Nullable<HTMLDivElement>): void => {
    runningEntryRef.current = element
  }, [])

  const topBarButton = (
    <IconButton
      variant="ghost"
      size="icon-sm"
      className={styles.topBarButton}
      title={t('devWorkbench.backgroundConsoleTitle')}
      label={t('devWorkbench.backgroundConsoleTitle')}
      aria-pressed={open}
      data-active={open ? 'true' : 'false'}
      onClick={() => onOpenChange(!open)}
    >
      <TerminalWindowIcon size={18} />
    </IconButton>
  )

  return (
    <>
      {resolvedTopBarHost ? createPortal(topBarButton, resolvedTopBarHost) : null}
      {open ? (
        <section
          ref={panelRef}
          className={styles.panel}
          aria-label={t('devWorkbench.backgroundConsoleTitle')}
          style={panelStyle}
        >
          <header className={styles.panelHeader} {...panelHeaderDragProps}>
            <div className={styles.panelTitle}>
              <TerminalWindowIcon size={15} />
              <Text>{t('devWorkbench.backgroundConsoleTitle')}</Text>
            </div>
            <div className={styles.panelHeaderActions}>
              <Text className={styles.panelCount}>{entries.length}</Text>
              <IconButton
                variant="ghost"
                size="icon-sm"
                className={styles.closeButton}
                label={t('common.close')}
                title={t('common.close')}
                onPointerDown={(event) => {
                  event.stopPropagation()
                }}
                onClick={() => onOpenChange(false)}
              >
                <XIcon size={14} />
              </IconButton>
            </div>
          </header>
          {!entries.isEmpty ? (
            <div className={styles.commandList}>
              {entries.map((entry) => (
                <ChatCommandConsoleRow
                  key={`${entry.id}:${entry.isRunning ? 'running' : 'idle'}`}
                  active={entry.id === runningEntryId}
                  entry={entry}
                  locale={locale}
                  sessionId={sessionId}
                  onRunningEntryMount={handleRunningEntryMount}
                />
              ))}
            </div>
          ) : (
            <div className={styles.emptyState}>{t('workbench.noRecentCommands')}</div>
          )}
        </section>
      ) : null}
    </>
  )
}
