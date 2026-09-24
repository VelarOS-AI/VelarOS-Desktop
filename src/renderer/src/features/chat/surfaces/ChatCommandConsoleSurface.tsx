// 域：**独立命令台窗口**（把会话里的命令并列成一条时间线，并接一个输入行）。
//
// ## 两类行（合流成同一种行，来源只体现在图标上）
//  1. **转录里的命令调用**：旧会话里 `project:run` / `system:run` 的 `tool-call` 块，只读派生——
//     转录变它就变；`isRunning` 兼看块自身与后台任务表。ScriptAct 会话的执行记录不是这种块。
//  2. **控制台任务**：带控制台的后台任务（`chatCommandConsoleRuntime`）——用户在这里敲的命令，
//     以及 Agent 以交互方式起、等用户输入的命令。输出按游标增量读，状态按会话留在 renderer 生命周期内，
//     关闭/重开窗口不丢。
//
// ## 输入行
//  有控制台任务在跑且收输入时，输入行接在最新那条上：回车把这一行写给它，中断按钮发 Ctrl+C；
//  没有时回车在会话的执行根里起一条新命令。
//
// ## 时序（改这些会破什么）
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
import type { AppLocale, ToolCallBlock } from '@velaros/ipc/protocol'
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
import { Result } from '@velaros-ai/core/result'
import type { ShellDescriptor } from '@velaros-ai/velaros/shell/contracts'
import type { ProjectBackgroundProcessInfo, ProjectCommandResult } from '@velaros/ipc'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'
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
import { translateAppErrorMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { projectToolCallBlockForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import {
  interruptChatCommandConsoleCommand,
  runChatCommandConsoleCommand,
  sendChatCommandConsoleInput,
  useChatCommandConsoleSessionState,
} from './chatCommandConsoleRuntime'
import { ChatCommandConsoleWindow } from './ChatCommandConsoleWindow'
import { type ChatCommandConsoleTask, commandOutputDisplayLimit } from './ChatCommandConsoleState'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

interface ChatCommandConsoleSurfaceProps {
  activationRequest: number
  messages: ChatMessage[]
  sessionId: string
  onClose: () => void
}

/** 命令台里的一行：按命令卡的形状展示，来源只决定图标。 */
interface ChatCommandConsoleEntry {
  id: string
  source: 'agent' | 'human'
  block: ToolCallBlock
  result: Nullable<ProjectCommandResult>
  backgroundProcess: Nullable<ProjectBackgroundProcessInfo>
  /** 还在跑、可以停下的后台任务。 */
  runningTaskId: Nullable<string>
  command: string
  cwd: Nullable<string>
  isRunning: boolean
  stdout?: string
  stderr?: string
  shell?: ShellDescriptor
  /** 有一段输出再也看不到了。 */
  outputIncomplete: boolean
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

function collectTranscriptCommandEntries(
  messages: ChatMessage[],
  backgroundTasks: SystemBackgroundTaskRecord[]
): ChatCommandConsoleEntry[] {
  const runningTaskIds = new Set(
    backgroundTasks.filter((task) => task.status === 'running').map((task) => task.id)
  )
  const entries: ChatCommandConsoleEntry[] = []

  for (const message of messages) {
    for (const [blockIndex, block] of message.blocks.entries()) {
      if (block.type !== 'tool-call' || !isCommandToolName(block.toolName)) continue

      const args = normalizeArgs(block.args)
      const result = isProjectCommandResult(block.result) ? block.result : null
      const backgroundProcess = toNullable(result?.backgroundProcess)
      const runningTaskId =
        backgroundProcess?.taskId && runningTaskIds.has(backgroundProcess.taskId)
          ? backgroundProcess.taskId
          : null

      entries.push({
        id: `${message.id}:${block.toolCallId}:${blockIndex}`,
        source: 'agent',
        block,
        result,
        backgroundProcess,
        runningTaskId,
        command: result?.command ?? args.command ?? '',
        cwd: toNullable(result?.cwd ?? args.cwd),
        isRunning: !!block.isRunning || !!runningTaskId,
        outputIncomplete:
          !!result?.capture &&
          (result.capture.status !== 'complete' || result.capture.decodeErrors > 0),
      })
    }
  }

  return entries
}

/** 控制台任务按命令卡的形状展示：跑完后才有结果（退出码、耗时）。 */
function toConsoleEntry(task: ChatCommandConsoleTask): ChatCommandConsoleEntry {
  const isRunning = task.status === 'running'
  const finishedAt = toNullable(task.finishedAt)
  const block: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: task.taskId,
    toolName: 'run_command',
    args: { command: task.command, cwd: task.cwd },
    isRunning,
    startedAt: task.startedAt,
  }
  if (finishedAt) block.finishedAt = finishedAt
  const result: Nullable<ProjectCommandResult> = isRunning
    ? null
    : {
        command: task.command,
        cwd: task.cwd,
        exitCode: toNullable(task.exitCode),
        signal: toNullable(task.signal),
        stdout: task.output,
        stderr: '',
        durationMs: Math.max(0, (finishedAt ?? task.startedAt) - task.startedAt),
        timedOut: false,
        aborted: !!task.signal,
        truncated: task.droppedChars > 0,
        success: task.exitCode === 0,
        verification: {
          kind: 'unknown',
          status: task.exitCode === 0 ? 'passed' : 'failed',
          issues: [],
        },
      }

  return {
    id: `console:${task.taskId}`,
    source: task.source,
    block,
    result,
    backgroundProcess: null,
    runningTaskId: isRunning ? task.taskId : null,
    command: task.command,
    cwd: task.cwd,
    isRunning,
    stdout: task.output,
    stderr: '',
    shell: task.shell,
    outputIncomplete: task.droppedChars > 0,
  }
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
  const runningTaskId = entry.runningTaskId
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
      messageLatest.current.open({
        title: tLatest.current('commandTool.terminateBackgroundErrorTitle'),
        description:
          translateAppErrorMessage(locale, error).trim() ||
          tLatest.current('commandTool.terminateBackgroundErrorFallback'),
        tone: 'error',
        showClose: true,
      })
    } finally {
      setIsTerminatingBackgroundTask(false)
    }
  }, [locale, messageLatest, runningTaskId, sessionId, tLatest])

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
        {entry.outputIncomplete && <p role="status">{t('commandConsole.outputIncomplete')}</p>}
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
  messages,
  sessionId,
  onClose,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const timers = useTimerScope('ChatCommandConsoleSurface')
  const runningEntryRef = useRef<Nullable<HTMLDivElement>>(null)
  const [consoleInput, setConsoleInput] = useState('')
  const [starting, setStarting] = useState(false)
  const consoleState = useChatCommandConsoleSessionState(sessionId)
  const backgroundTasks = useDebugBackgroundTasks(true, sessionId)
  const transcriptEntries = useMemo(
    () => collectTranscriptCommandEntries(messages, backgroundTasks),
    [backgroundTasks, messages]
  )
  const entries = [...transcriptEntries, ...consoleState.tasks.map(toConsoleEntry)]
  const runningEntryId = getCurrentRunningEntryId(entries)
  // 输入行接在最新一条还在跑、还收输入的控制台任务上；没有就起新命令。
  const inputTask = consoleState.tasks.findLast(
    (task) => task.status === 'running' && task.acceptsInput
  )
  const canSubmit = inputTask ? true : !!consoleInput.trim() && !starting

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

  const showCommandError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current('commandConsole.commandFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault()

      if (inputTask) {
        const text = consoleInput
        setConsoleInput('')
        try {
          const written = await sendChatCommandConsoleInput(sessionId, inputTask.taskId, text)
          if (!written.accepted)
            messageLatest.current.open({
              title: tLatest.current(
                written.status === 'running'
                  ? 'commandConsole.inputPending'
                  : 'commandConsole.inputClosed'
              ),
              tone: 'warning',
            })
        } catch (error) {
          showCommandError(error)
        }
        return
      }

      const command = consoleInput.trim()
      if (!command || starting) return

      setConsoleInput('')
      setStarting(true)
      try {
        await runChatCommandConsoleCommand(sessionId, command)
      } catch (error) {
        showCommandError(error)
      } finally {
        setStarting(false)
      }
    },
    [consoleInput, inputTask, messageLatest, sessionId, showCommandError, starting, tLatest]
  )

  const handleInterrupt = useCallback(async (): Promise<void> => {
    if (!inputTask) return
    try {
      const interrupted = await interruptChatCommandConsoleCommand(sessionId, inputTask.taskId)
      if (!interrupted.accepted && interrupted.status === 'running')
        messageLatest.current.open({
          title: tLatest.current('commandConsole.interruptFailed'),
          tone: 'warning',
        })
    } catch (error) {
      showCommandError(error)
    }
  }, [inputTask, messageLatest, sessionId, showCommandError, tLatest])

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
          <form className={styles.commandInputForm} onSubmit={handleSubmit}>
            <TerminalWindowIcon size={14} className={styles.commandInputIcon} />
            <input
              className={styles.commandInput}
              value={consoleInput}
              disabled={starting}
              placeholder={t(
                inputTask ? 'commandConsole.inputPlaceholder' : 'commandConsole.commandPlaceholder'
              )}
              spellCheck={false}
              onChange={(event) => setConsoleInput(event.currentTarget.value)}
            />
            {inputTask && (
              <button
                type="button"
                className={styles.commandInputSubmit}
                onClick={() => void handleInterrupt()}
                aria-label={t('commandConsole.interruptCommand')}
                title={t('commandConsole.interruptCommand')}
              >
                <StopIcon size={13} />
              </button>
            )}
            <button
              type="submit"
              className={styles.commandInputSubmit}
              disabled={!canSubmit}
              aria-label={t(inputTask ? 'commandConsole.sendInput' : 'commandConsole.runCommand')}
              title={t(inputTask ? 'commandConsole.sendInput' : 'commandConsole.runCommand')}
            >
              <ArrowUpIcon size={13} />
            </button>
          </form>
        </div>
      </section>
    </ChatCommandConsoleWindow>
  )
}
