// 域：**独立命令台窗口**（把会话里所有命令类工具调用与用户手敲的命令并列成一条时间线，并接一个输入行）。
//
// ## 两条命令来源（合流成同一种行，来源只体现在图标与 id 前缀上）
//  1. **agent**：从转录里筛 `tool-call` 块投影而来（`collectCommandConsoleEntries`），
//     是**只读派生**——没有本地状态，转录变它就变；`isRunning` 兼看块自身与后台任务表。
//  2. **human**：由 `chatCommandConsoleRuntime` 发起 `runProjectCommand`，用
//     `console-<ts>-<rand>` 作 runId 兼 toolCallId；状态按 sessionId 留在 renderer 生命周期内，
//     因此关闭/重开原生窗口不会丢正在运行的命令与结果。
//
// ## 时序（改这些会破什么）
//  - 输出以带序号的有限快照传递，renderer 确认接收后主进程才继续推送；运行快照支持重开后恢复。
//  - **`sessionId` 必须进 submit 回调的依赖表**：命令是按会话授权与定位的，漏了它会拿上一个会话的
//    id 去跑当前会话的命令（曾经就是这么错的）。会话切换会关闭窗口，但闭包不会自己更新。
//  - **行的 key 带运行态**：`running → idle` 时 key 变化会重挂该行，从而让 `defaultOpen={isRunning}`
//    重新求值——命令跑完自动收起详情。要保持"跑完仍展开"的话得改的是这个 key，不是 defaultOpen。
import {
  type FormEvent,
  memo,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowUpIcon,
  RobotIcon,
  SpinnerGapIcon,
  StopIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'
import type { AppLocale, ToolCallBlock } from '@velaros-ai/agent/protocol'
import {
  isBoolean,
  isEmpty,
  isNumber,
  isPresent,
  isRecord,
  isString,
  optionalWhen,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { ProjectCommandResult } from '@velaros-ai/project/contracts'
import type { SystemBackgroundTaskRecord } from '@velaros-ai/system/contracts'
import { truncateLocalizedCommandOutput } from '@velaros-ai/ui/conversation'
import {
  getStatusTone,
  normalizeArgs,
} from '@velaros-ai/ui/conversation/tool-render/command/commandToolRender.shared'
import { CommandToolRenderDetails } from '@velaros-ai/ui/conversation/tool-render/command/CommandToolRenderDetails'
import { ToolDisclosureCard } from '@velaros-ai/ui/product/layout/ToolDisclosureCard'

import { isCommandToolName } from '@shared/constants/toolRendering'
import type { ChatMessage } from '@hooks/chat'
import { useDebugBackgroundTasks } from '@hooks/debug/useDebugBackgroundTasks'
import { useTimerScope } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'
import { projectToolCallBlockForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import { resolveChatCommandConsoleProjectRoot } from './chatCommandConsoleProjectRoot'
import {
  type ChatCommandConsoleEntry,
  runChatCommandConsoleCommand,
  cancelChatCommandConsoleCommand,
  useChatCommandConsoleSessionState,
} from './chatCommandConsoleRuntime'
import { ChatCommandConsoleWindow } from './ChatCommandConsoleWindow'
import { commandOutputDisplayLimit } from './ChatCommandConsoleState'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

interface ChatCommandConsoleSurfaceProps {
  activationRequest: number
  activeProjectRootPath: Nullable<string>
  messages: ChatMessage[]
  sessionId: string
  sessionRootPath: Nullable<string>
  onClose: () => void
}

function isProjectCommandResult(value: unknown): value is ProjectCommandResult {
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
      const result = isProjectCommandResult(block.result) ? block.result : null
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
  const titleText = displayCommand || entry.block.toolName
  const stdoutSource = entry.stdout ?? entry.result?.stdout ?? ''
  const stderrSource = entry.stderr ?? entry.result?.stderr ?? ''
  const stdout = stdoutSource
    ? truncateLocalizedCommandOutput(stdoutSource, locale, commandOutputDisplayLimit(stdoutSource))
    : ''
  const stderr = stderrSource
    ? truncateLocalizedCommandOutput(stderrSource, locale, commandOutputDisplayLimit(stderrSource))
    : ''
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
        {entry.shell && (
          <div className={styles.cardMeta}>
            <span>{entry.shell.name}</span>
            {entry.shell.recommendation?.code === 'INSTALL_GIT_BASH' && (
              <button
                type="button"
                className={styles.terminateButton}
                onClick={() =>
                  window.open('https://git-scm.com/downloads/win', '_blank', 'noopener,noreferrer')
                }
              >
                {t('commandConsole.installGitBash')}
              </button>
            )}
          </div>
        )}
        {entry.result?.capture &&
          (entry.result.capture.status !== 'complete' || entry.result.capture.decodeErrors > 0) && (
            <p role="status">{t('commandConsole.outputIncomplete')}</p>
          )}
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
  activationRequest,
  activeProjectRootPath,
  messages,
  sessionId,
  sessionRootPath,
  onClose,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('ChatCommandConsoleSurface')
  const runningEntryRef = useRef<Nullable<HTMLDivElement>>(null)
  const [humanCommandInput, setHumanCommandInput] = useState('')
  const humanCommandState = useChatCommandConsoleSessionState(sessionId)
  const humanCommandRunId = humanCommandState.runningRunId
  const backgroundTasks = useDebugBackgroundTasks(true, sessionId)
  const agentEntries = useMemo(
    () => collectCommandConsoleEntries(messages, backgroundTasks),
    [backgroundTasks, messages]
  )
  const entries = [...agentEntries, ...humanCommandState.entries]
  const runningEntryId = getCurrentRunningEntryId(entries)
  const commandProjectRoot = resolveChatCommandConsoleProjectRoot({
    activeProjectRootPath,
    sessionRootPath,
  })
  const canRunHumanCommand = !!humanCommandInput.trim() && !humanCommandRunId

  useEffect(() => {
    if (!runningEntryId) return undefined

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
  }, [entries.length, runningEntryId, timers])

  const handleRunningEntryMount = useCallback((element: Nullable<HTMLDivElement>): void => {
    runningEntryRef.current = element
  }, [])

  const handleHumanCommandSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault()

      const command = humanCommandInput.trim()
      const projectRoot = commandProjectRoot
      if (!command || humanCommandRunId) return

      setHumanCommandInput('')

      try {
        await runChatCommandConsoleCommand({ command, projectRoot, sessionId })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('commandConsole.commandFailed'),
          description: appError.message,
        })
      }
    },
    [commandProjectRoot, humanCommandInput, humanCommandRunId, messageLatest, sessionId, tLatest]
  )

  const handleHumanCommandCancel = useCallback(async (): Promise<void> => {
    if (!humanCommandRunId) return
    try {
      await cancelChatCommandConsoleCommand(sessionId, humanCommandRunId)
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('commandConsole.commandFailed'),
        description: AppError.from(error).message,
      })
    }
  }, [humanCommandRunId, sessionId, messageLatest, tLatest])

  return (
    <ChatCommandConsoleWindow
      activationRequest={activationRequest}
      title={t('commandConsole.title')}
      onClose={onClose}
    >
      <section className={styles.window} aria-label={t('commandConsole.title')}>
        <div className={styles.windowSafeArea} aria-hidden="true" />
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
              disabled={!!humanCommandRunId}
              placeholder={t('commandConsole.commandPlaceholder')}
              spellCheck={false}
              onChange={(event) => setHumanCommandInput(event.currentTarget.value)}
            />
            <button
              type={humanCommandRunId ? 'button' : 'submit'}
              className={styles.commandInputSubmit}
              disabled={!humanCommandRunId && !canRunHumanCommand}
              onClick={humanCommandRunId ? handleHumanCommandCancel : undefined}
              aria-label={t(
                humanCommandRunId ? 'commandConsole.stopCommand' : 'commandConsole.runCommand'
              )}
              title={t(
                humanCommandRunId ? 'commandConsole.stopCommand' : 'commandConsole.runCommand'
              )}
            >
              {humanCommandRunId ? <StopIcon size={13} /> : <ArrowUpIcon size={13} />}
            </button>
          </form>
        </div>
      </section>
    </ChatCommandConsoleWindow>
  )
}
