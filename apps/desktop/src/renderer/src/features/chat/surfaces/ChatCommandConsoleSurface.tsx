import {
  type CSSProperties,
  type FormEvent,
  memo,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpIcon,
  RobotIcon,
  SpinnerGapIcon,
  StopIcon,
  TerminalWindowIcon,
  XIcon,
} from '@phosphor-icons/react'
import { isRecord } from '@utils'
import {
  isBoolean,
  isEmpty,
  isNumber,
  isPresent,
  isString,
  optionalWhen,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { AppLocale, ToolCallBlock } from '@velaros-ai/core/types'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system-tools/contracts'
import { getToolDisplayName } from '@velaros-ai/ui/conversation'
import { truncateLocalizedCommandOutput } from '@velaros-ai/ui/conversation'
import {
  getStatusTone,
  normalizeArgs,
} from '@velaros-ai/ui/conversation/tool-render/command/commandToolRender.shared'
import { CommandToolRenderDetails } from '@velaros-ai/ui/conversation/tool-render/command/CommandToolRenderDetails'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { ToolDisclosureCard } from '@velaros-ai/ui/product/layout/ToolDisclosureCard'
import type { WorkspaceBackgroundProcessInfo, WorkspaceCommandResult } from '@velaros-ai/workspace/contracts'

import type {
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectRunCommandResult,
} from '@velaros/ipc'

import { isCommandToolName } from '@shared/constants/toolRendering'
import type { ChatMessage } from '@hooks/chat'
import { useDebugBackgroundTasks } from '@hooks/debug/useDebugBackgroundTasks'
import { useTimerScope } from '@hooks/generic'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'
import { projectToolCallBlockForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import { resolveChatCommandConsoleProjectRoot } from './chatCommandConsoleProjectRoot'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

const DefaultTopBarHostId = 'chat-workspace-stage-topbar-controls'
const ManualCommandTimeoutMs = 60_000
const ManualCommandOutputChars = 12_000

type ChatCommandConsoleEntrySource = 'agent' | 'human'

interface ChatCommandConsoleEntry {
  id: string
  source: ChatCommandConsoleEntrySource
  block: ToolCallBlock
  result: Nullable<WorkspaceCommandResult>
  backgroundProcess: Nullable<WorkspaceBackgroundProcessInfo>
  runningBackgroundTask: Nullable<SystemBackgroundTaskRecord>
  command: string
  cwd: Nullable<string>
  isRunning: boolean
  stdout?: string
  stderr?: string
}

interface ChatCommandConsoleSurfaceProps {
  activeProjectRootPath: Nullable<string>
  messages: ChatMessage[]
  open: boolean
  sessionId: string
  sessionRootPath: Nullable<string>
  topBarHost?: LooseOptional<HTMLElement>
  topBarHostId?: string
  showTrigger?: boolean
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

function getVerificationStatus(
  result: WorkspaceProjectRunCommandResult
): WorkspaceCommandResult['verification']['status'] {
  if (result.timedOut) return 'timed-out'
  return result.success ? 'passed' : 'failed'
}

function toWorkspaceCommandResult(
  result: WorkspaceProjectRunCommandResult
): WorkspaceCommandResult {
  return {
    command: result.command,
    cwd: result.cwd,
    exitCode: result.exitCode,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    aborted: false,
    truncated: result.truncated,
    success: result.success,
    verification: {
      kind: 'unknown',
      status: getVerificationStatus(result),
      issues: [],
    },
  }
}

function createManualCommandBlock(input: {
  runId: string
  command: string
  cwd: string
  startedAt: number
  isRunning: boolean
  result?: LooseOptional<WorkspaceCommandResult>
  error?: LooseOptional<string>
  finishedAt?: LooseOptional<number>
}): ToolCallBlock {
  const block: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: input.runId,
    toolName: 'run_command',
    args: {
      command: input.command,
      cwd: input.cwd,
      timeoutMs: ManualCommandTimeoutMs,
    },
    isRunning: input.isRunning,
    startedAt: input.startedAt,
  }

  if (isPresent(input.result)) block.result = input.result
  if (isPresent(input.error)) block.error = input.error
  if (isPresent(input.finishedAt)) block.finishedAt = input.finishedAt

  return block
}

function createManualCommandEntry(input: {
  runId: string
  command: string
  projectRoot: string
  startedAt: number
}): ChatCommandConsoleEntry {
  return {
    id: `human:${input.runId}`,
    source: 'human',
    block: createManualCommandBlock({
      runId: input.runId,
      command: input.command,
      cwd: input.projectRoot,
      startedAt: input.startedAt,
      isRunning: true,
    }),
    result: null,
    backgroundProcess: null,
    runningBackgroundTask: null,
    command: input.command,
    cwd: input.projectRoot,
    isRunning: true,
    stdout: '',
    stderr: '',
  }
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
        source: 'agent',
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
  const conversationStatusBlock = projectToolCallBlockForConversationUi(statusBlock)
  const tone = getStatusTone(conversationStatusBlock, entry.result)
  const displayCommand = entry.command
  const titleText = displayCommand || getToolDisplayName(entry.block.toolName, locale)
  const stdoutSource = entry.stdout ?? entry.result?.stdout ?? ''
  const stderrSource = entry.stderr ?? entry.result?.stderr ?? ''
  const stdout = stdoutSource ? truncateLocalizedCommandOutput(stdoutSource, locale) : ''
  const stderr = stderrSource ? truncateLocalizedCommandOutput(stderrSource, locale) : ''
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

  const cardMeta = canTerminateBackgroundTask ? (
    <span className={styles.cardMeta}>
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
    </span>
  ) : undefined
  const leadingIcon = (
    <span className={styles.leadingIcon}>
      {entry.source === 'agent' ? <RobotIcon size={13} /> : <TerminalWindowIcon size={13} />}
    </span>
  )

  return (
    <div
      ref={optionalWhen(active, onRunningEntryMount)}
      className={styles.commandRow}
      data-active={active}
    >
      <ToolDisclosureCard
        className={styles.commandCard}
        statusTone={tone}
        defaultOpen={entry.isRunning}
        leadingIcon={leadingIcon}
        title={
          <span className={styles.commandTitle} title={titleText}>
            {titleText}
          </span>
        }
        meta={cardMeta}
      >
        <CommandToolRenderDetails
          block={conversationStatusBlock}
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
  activeProjectRootPath,
  messages,
  open,
  sessionId,
  sessionRootPath,
  topBarHost = null,
  topBarHostId = DefaultTopBarHostId,
  showTrigger = true,
  onOpenChange,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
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
  const [humanCommandInput, setHumanCommandInput] = useState('')
  const [humanCommandRunId, setHumanCommandRunId] = useState<Nullable<string>>(null)
  const [humanCommandEntries, setHumanCommandEntries] = useState<ChatCommandConsoleEntry[]>([])
  const backgroundTasks = useDebugBackgroundTasks(open, sessionId)
  const agentEntries = useMemo(
    () => collectCommandConsoleEntries(messages, backgroundTasks),
    [backgroundTasks, messages]
  )
  const entries = [...agentEntries, ...humanCommandEntries]
  const runningEntryId = getCurrentRunningEntryId(entries)
  const commandProjectRoot = resolveChatCommandConsoleProjectRoot({
    activeProjectRootPath,
    sessionRootPath,
  })
  const canRunHumanCommand =
    !!commandProjectRoot && !!humanCommandInput.trim() && !humanCommandRunId
  const panelStyle = useMemo<CSSProperties | undefined>(() => {
    if (!dragStyle) return undefined

    return {
      ...dragStyle,
      right: 'auto',
    }
  }, [dragStyle])

  useEffect(
    () =>
      rendererIpc.workspace.onProjectCommandOutput((event: WorkspaceProjectCommandOutputEvent) => {
        if (event.closed || !event.chunk) return

        setHumanCommandEntries((current) => {
          let changed = false
          const next = current.map((entry) => {
            if (entry.block.toolCallId !== event.runId) return entry
            if (event.stream === 'system') return entry

            changed = true
            return {
              ...entry,
              stdout:
                event.stream === 'stdout' ? `${entry.stdout ?? ''}${event.chunk}` : entry.stdout,
              stderr:
                event.stream === 'stderr' ? `${entry.stderr ?? ''}${event.chunk}` : entry.stderr,
            }
          })

          return changed ? next : current
        })
      }),
    []
  )

  useEffect(() => {
    dragBoundaryRef.current = document.documentElement
  }, [])

  useEffect(() => {
    setHumanCommandInput('')
    setHumanCommandRunId(null)
    setHumanCommandEntries([])
  }, [sessionId])

  useEffect(() => {
    if (!showTrigger) {
      setResolvedTopBarHost(null)
      return
    }

    if (topBarHost) {
      setResolvedTopBarHost(topBarHost)
      return
    }

    setResolvedTopBarHost(document.getElementById(topBarHostId))
  }, [showTrigger, topBarHost, topBarHostId])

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

  const handleHumanCommandSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault()

      const command = humanCommandInput.trim()
      const projectRoot = commandProjectRoot
      if (!command || !projectRoot || humanCommandRunId) return

      const startedAt = Date.now()
      const runId = `console-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
      setHumanCommandInput('')
      setHumanCommandRunId(runId)
      setHumanCommandEntries((current) => [
        ...current,
        createManualCommandEntry({
          runId,
          command,
          projectRoot,
          startedAt,
        }),
      ])

      try {
        const projectCommandResult = Result.unwrap(
          await rendererIpc.workspace.runProjectCommand({
            sessionId,
            projectRoot,
            command,
            runId,
            timeoutMs: ManualCommandTimeoutMs,
            maxOutputChars: ManualCommandOutputChars,
          })
        )
        const result = toWorkspaceCommandResult(projectCommandResult)

        setHumanCommandEntries((current) =>
          current.map((entry) =>
            entry.block.toolCallId === runId
              ? {
                  ...entry,
                  block: createManualCommandBlock({
                    runId,
                    command,
                    cwd: result.cwd,
                    startedAt,
                    isRunning: false,
                    result,
                    finishedAt: projectCommandResult.finishedAt,
                  }),
                  result,
                  cwd: result.cwd,
                  isRunning: false,
                  stdout: result.stdout,
                  stderr: result.stderr,
                }
              : entry
          )
        )
      } catch (error) {
        const appError = AppError.from(error)
        setHumanCommandEntries((current) =>
          current.map((entry) =>
            entry.block.toolCallId === runId
              ? {
                  ...entry,
                  block: createManualCommandBlock({
                    runId,
                    command,
                    cwd: projectRoot,
                    startedAt,
                    isRunning: false,
                    error: appError.message,
                    finishedAt: Date.now(),
                  }),
                  isRunning: false,
                  stderr: `${entry.stderr ?? ''}${entry.stderr ? '\n' : ''}${appError.message}`,
                }
              : entry
          )
        )
        messageLatest.current.error({
          title: tLatest.current('commandConsole.commandFailed'),
          description: appError.message,
        })
      } finally {
        setHumanCommandRunId((current) => (current === runId ? null : current))
      }
    },
    [commandProjectRoot, humanCommandInput, humanCommandRunId, messageLatest, tLatest]
  )

  const topBarButton = (
    <IconButton
      variant="ghost"
      size="icon-sm"
      className={styles.topBarButton}
      title={t('commandConsole.title')}
      label={t('commandConsole.title')}
      aria-pressed={open}
      data-active={open}
      onClick={() => onOpenChange(!open)}
    >
      <TerminalWindowIcon size={18} />
    </IconButton>
  )

  return (
    <>
      {showTrigger && resolvedTopBarHost ? createPortal(topBarButton, resolvedTopBarHost) : null}
      {open && (
        <section
          ref={panelRef}
          className={styles.panel}
          aria-label={t('commandConsole.title')}
          style={panelStyle}
        >
          <header className={styles.panelHeader} {...panelHeaderDragProps}>
            <div className={styles.panelTitle}>
              <Text>{t('commandConsole.title')}</Text>
            </div>
            <div className={styles.panelHeaderActions}>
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
          <div className={styles.commandList}>
            {!isEmpty(entries) ? (
              entries.map((entry) => (
                <ChatCommandConsoleRow
                  key={`${entry.id}:${entry.isRunning ? 'running' : 'idle'}`}
                  active={entry.id === runningEntryId}
                  entry={entry}
                  locale={locale}
                  sessionId={sessionId}
                  onRunningEntryMount={handleRunningEntryMount}
                />
              ))
            ) : (
              <div className={styles.emptyState}>{t('commandConsole.noRecentCommands')}</div>
            )}
          </div>
          <div className={styles.commandInputDock}>
            <form className={styles.commandInputForm} onSubmit={handleHumanCommandSubmit}>
              <TerminalWindowIcon size={14} className={styles.commandInputIcon} />
              <input
                className={styles.commandInput}
                value={humanCommandInput}
                disabled={!commandProjectRoot || !!humanCommandRunId}
                placeholder={t('commandConsole.commandPlaceholder')}
                spellCheck={false}
                onChange={(event) => setHumanCommandInput(event.currentTarget.value)}
              />
              <button
                type="submit"
                className={styles.commandInputSubmit}
                disabled={!canRunHumanCommand}
                aria-label={t('commandConsole.runCommand')}
                title={t('commandConsole.runCommand')}
              >
                {humanCommandRunId ? (
                  <SpinnerGapIcon size={13} className={styles.spinIcon} />
                ) : (
                  <ArrowUpIcon size={13} />
                )}
              </button>
            </form>
          </div>
        </section>
      )}
    </>
  )
}
