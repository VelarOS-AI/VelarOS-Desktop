// 域：**独立命令台窗口**：左边一列命令，右边是选中那条的终端（或旧会话里命令的结果），底部起新命令。
//
// ## 两类条目
//  1. **转录里的命令调用**：旧会话里 `project:run` / `system:run` 的 `tool-call` 块，只读派生——转录变它就变；
//     `isRunning` 兼看块自身与后台任务表。选中时按命令卡的样子显示结果。ScriptAct 会话的执行记录不是这种块。
//  2. **控制台任务**：带控制台的后台任务（`chatCommandConsoleRuntime`）——用户在这里敲的命令，以及 Agent 以交互方式
//     起、等用户输入的命令。选中时右边是它的终端（`consoleTerminals`）：真终端里按键直接进进程，管道后面的只显示输出。
//
// ## 选中与聚焦
//  命令台带着任务 id 打开（Agent 新起的交互式命令、这里刚起的命令）就选中它，并把键盘焦点给它的终端；
//  没指定时选最新一条还收输入的，再没有就选最新一条。点左边的条目同样选中并聚焦。
//
// ## 输入行
//  选中的是管道后面、还收输入的任务时，回车把这一行写给它（命令台补回显），Ctrl+C 给它发中断；
//  否则在会话的执行根里起一条新命令。真终端里的中断就在终端里按 Ctrl+C。
//
// ## 时序（改这些会破什么）
//  - **`sessionId` 必须进 submit 回调的依赖表**：命令是按会话授权与定位的，漏了它会拿上一个会话的
//    id 去跑当前会话的命令（曾经就是这么错的）。会话切换会关闭窗口，但闭包不会自己更新。
//  - **终端随窗口释放**：终端画在子窗里，窗口一关全部释放；重开时重建，按 cursor 从 Platform 的控制台缓冲回头读。
import {
  type FormEvent,
  type KeyboardEvent,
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
import type { ProjectBackgroundProcessInfo, ProjectCommandResult } from '@velaros/ipc'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'
import type { AppLocale, ToolCallBlock } from '@velaros/ipc/protocol'

import {
  truncateLocalizedCommandOutput,
  useConversationTranslatorRuntime,
} from '@velaros-ai/ui/conversation'
import {
  getStatusTone,
  normalizeArgs,
} from '@velaros-ai/ui/conversation/tool-render/command/commandToolRender.shared'
import { CommandToolRenderDetails } from '@velaros-ai/ui/conversation/tool-render/command/CommandToolRenderDetails'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { ToolDisclosureCard } from '@velaros-ai/ui/product/layout/ToolDisclosureCard'
import {
  isBoolean,
  isEmpty,
  isNumber,
  isPresent,
  isRecord,
  isString,
  optionalWhen,
  toNullable,
} from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { isCommandToolName } from '@shared/constants/toolRendering'
import { type ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'
import { useDebugBackgroundTasks } from '@/hooks/debug/useDebugBackgroundTasks'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import { projectToolCallBlockForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import {
  interruptChatCommandConsoleCommand,
  runChatCommandConsoleCommand,
  sendChatCommandConsoleLine,
  useChatCommandConsoleSessionState,
} from './chatCommandConsoleRuntime'
import { type ChatCommandConsoleTask, commandOutputDisplayLimit } from './ChatCommandConsoleState'
import { ChatCommandConsoleTerminal } from './ChatCommandConsoleTerminal'
import { ChatCommandConsoleWindow } from './ChatCommandConsoleWindow'
import { releaseConsoleTerminals } from './consoleTerminals'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

type Translate = ReturnType<typeof useStableGlobalMessageTranslate>['t']

interface ChatCommandConsoleSurfaceProps {
  activationRequest: number
  /** 打开或聚焦时要选中的控制台任务。 */
  focusTaskId: Nullable<string>
  messages: ChatMessage[]
  sessionId: string
  onClose: () => void
}

/** 旧会话转录里的一条命令调用，按命令卡的形状展示。 */
interface ChatCommandConsoleEntry {
  id: string
  block: ToolCallBlock
  result: Nullable<ProjectCommandResult>
  backgroundProcess: Nullable<ProjectBackgroundProcessInfo>
  /** 还在跑、可以停下的后台任务。 */
  runningTaskId: Nullable<string>
  command: string
  cwd: Nullable<string>
  isRunning: boolean
  /** 有一段输出再也看不到了。 */
  outputIncomplete: boolean
}

/** 条目此刻的状态类别：收输入、在跑、成功、失败、不明；失败的状态文字标红，没指定时选中最新一条收输入的。 */
type ChatCommandConsoleTone = 'input' | 'running' | 'success' | 'error' | 'idle'

/** 左边列表里的一条：控制台任务，或旧会话转录里的命令调用。 */
interface ChatCommandConsoleItem {
  id: string
  source: 'agent' | 'human'
  command: string
  tone: ChatCommandConsoleTone
  statusLabel: string
  task: Nullable<ChatCommandConsoleTask>
  entry: Nullable<ChatCommandConsoleEntry>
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
    isRecord(value.completion)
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

const consoleItemId = (taskId: string): string => `console:${taskId}`

/** 控制台任务此刻的状态类别与一句状态：在跑（收不收输入）、完成、退出码非零（标红）、被信号停下（多是自己停的，不标红）、状态不明。 */
function consoleItem(task: ChatCommandConsoleTask, t: Translate): ChatCommandConsoleItem {
  const failedCode = task.exitCode ?? '?'
  const [tone, statusLabel]: [ChatCommandConsoleTone, string] =
    task.status === 'running'
      ? [task.acceptsInput ? 'input' : 'running', t('commandConsole.statusRunning')]
      : task.status === 'unknown'
        ? ['idle', t('commandConsole.statusUnknown')]
        : task.signal
          ? ['idle', t('commandConsole.statusSignal', { signal: task.signal })]
          : task.exitCode === 0
            ? ['success', t('commandConsole.statusSucceeded')]
            : ['error', t('commandConsole.statusExitCode', { code: failedCode })]
  return {
    id: consoleItemId(task.taskId),
    source: task.source,
    command: task.command,
    tone,
    statusLabel,
    task,
    entry: null,
  }
}

/** 旧会话里的命令调用：在跑、成功、失败，没有结果的不上色。 */
function transcriptItem(entry: ChatCommandConsoleEntry, t: Translate): ChatCommandConsoleItem {
  const [tone, statusLabel]: [ChatCommandConsoleTone, string] = entry.isRunning
    ? ['running', t('commandConsole.statusRunning')]
    : !entry.result
      ? ['idle', t('commandConsole.statusUnknown')]
      : entry.result.success
        ? ['success', t('commandConsole.statusSucceeded')]
        : ['error', t('commandConsole.statusExitCode', { code: entry.result.exitCode ?? '?' })]
  return {
    id: entry.id,
    source: 'agent',
    command: entry.command || entry.block.toolName,
    tone,
    statusLabel,
    task: null,
    entry,
  }
}

/** 没指定选哪条时：最新一条还收输入的，再没有就最新一条。 */
function defaultItem(items: readonly ChatCommandConsoleItem[]): Nullable<ChatCommandConsoleItem> {
  return toNullable(items.findLast((item) => item.tone === 'input') ?? items.at(-1))
}

function getStatusBlock(entry: ChatCommandConsoleEntry): ToolCallBlock {
  if (!entry.isRunning || entry.block.isRunning) return entry.block

  return {
    ...entry.block,
    isRunning: true,
  }
}

interface ChatCommandConsoleListItemProps {
  item: ChatCommandConsoleItem
  selected: boolean
  onSelect: (id: string) => void
}

/** 左边的一条：来源图标、命令、状态，底色表状态；选中的露在可见处。 */
const ChatCommandConsoleListItem = memo(function ChatCommandConsoleListItem({
  item,
  selected,
  onSelect,
}: ChatCommandConsoleListItemProps): ReactElement {
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (selected) buttonRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.taskItem}
      data-tone={item.tone}
      data-selected={selected}
      aria-pressed={selected}
      title={item.command}
      onClick={() => onSelect(item.id)}
    >
      <span className={styles.taskItemIcon}>
        {item.source === 'agent' ? <RobotIcon size={13} /> : <TerminalWindowIcon size={13} />}
      </span>
      <span className={styles.taskItemBody}>
        <span className={styles.taskItemCommand}>{item.command}</span>
        <span className={styles.taskItemStatus}>{item.statusLabel}</span>
      </span>
    </button>
  )
})

interface ChatCommandConsoleTaskPaneProps {
  sessionId: string
  task: ChatCommandConsoleTask
  focusRequest: number
}

/**
 * 一条控制台任务：头上是命令与目录，右边只有一个终止按钮（还在跑时），下面是它的终端。
 * 状态看左边那一条；中断在终端里按 Ctrl+C。头的高度和左边条目一样，两边的下边线对齐。
 */
function ChatCommandConsoleTaskPane({
  sessionId,
  task,
  focusRequest,
}: ChatCommandConsoleTaskPaneProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [terminating, setTerminating] = useState(false)
  const terminateLabel = t(
    terminating ? 'commandTool.terminateBackgroundPending' : 'commandTool.terminateBackground'
  )

  const handleTerminate = useCallback(async (): Promise<void> => {
    setTerminating(true)
    try {
      Result.unwrap(await rendererIpc.chat.terminateBackgroundTask(sessionId, task.taskId))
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
      setTerminating(false)
    }
  }, [locale, messageLatest, sessionId, tLatest, task.taskId])

  return (
    <div className={styles.pane}>
      <header className={styles.paneHeader}>
        <div className={styles.paneHeading}>
          <code className={styles.paneCommand} title={task.command}>
            {task.command}
          </code>
          <span className={styles.paneMeta}>
            <span className={styles.paneCwd} title={task.cwd}>
              {task.cwd}
            </span>
            {task.shell?.recommendation?.code === 'INSTALL_GIT_BASH' && (
              <button
                type="button"
                className={styles.paneLink}
                onClick={() =>
                  window.open('https://git-scm.com/downloads/win', '_blank', 'noopener,noreferrer')
                }
              >
                {t('commandConsole.installGitBash')}
              </button>
            )}
          </span>
        </div>
        {task.status === 'running' && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.paneAction}
            label={terminateLabel}
            title={terminateLabel}
            disabled={terminating}
            onClick={() => void handleTerminate()}
          >
            {terminating ? (
              <SpinnerGapIcon size={14} className={styles.spinIcon} />
            ) : (
              <StopIcon size={14} />
            )}
          </IconButton>
        )}
      </header>
      <div className={styles.terminalFrame}>
        <ChatCommandConsoleTerminal sessionId={sessionId} task={task} focusRequest={focusRequest} />
      </div>
    </div>
  )
}

interface ChatCommandConsoleRowProps {
  entry: ChatCommandConsoleEntry
  locale: AppLocale
  sessionId: string
}

/** 旧会话里的一条命令调用：按命令卡的样子展开结果，还在跑的后台任务可以停下。 */
function ChatCommandConsoleRow({
  entry,
  locale,
  sessionId,
}: ChatCommandConsoleRowProps): ReactElement {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const translator = useConversationTranslatorRuntime()
  const [isTerminatingBackgroundTask, setIsTerminatingBackgroundTask] = useState(false)
  const [backgroundTaskTerminated, setBackgroundTaskTerminated] = useState(false)
  const statusBlock = getStatusBlock(entry)
  const conversationStatusBlock = projectToolCallBlockForConversationUi(statusBlock)
  const tone = getStatusTone(conversationStatusBlock, entry.result)
  const titleText = entry.command || entry.block.toolName
  const stdoutSource = entry.result?.stdout ?? ''
  const stderrSource = entry.result?.stderr ?? ''
  const stdout = stdoutSource
    ? truncateLocalizedCommandOutput(
        stdoutSource,
        locale,
        commandOutputDisplayLimit(stdoutSource),
        translator
      )
    : ''
  const stderr = stderrSource
    ? truncateLocalizedCommandOutput(
        stderrSource,
        locale,
        commandOutputDisplayLimit(stderrSource),
        translator
      )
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

  return (
    <div className={styles.commandRow}>
      <ToolDisclosureCard
        className={styles.commandCard}
        statusTone={tone}
        defaultOpen
        leadingIcon={
          <span className={styles.leadingIcon}>
            <RobotIcon size={13} />
          </span>
        }
        title={
          <span className={styles.commandTitle} title={titleText}>
            {titleText}
          </span>
        }
        meta={cardMeta}
      >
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
}

export function ChatCommandConsoleSurface({
  activationRequest,
  focusTaskId,
  messages,
  sessionId,
  onClose,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [consoleInput, setConsoleInput] = useState('')
  const [starting, setStarting] = useState(false)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const consoleState = useChatCommandConsoleSessionState(sessionId)
  const backgroundTasks = useDebugBackgroundTasks(true, sessionId)
  const transcriptEntries = useMemo(
    () => collectTranscriptCommandEntries(messages, backgroundTasks),
    [backgroundTasks, messages]
  )
  const items = useMemo(
    () => [
      ...transcriptEntries.map((entry) => transcriptItem(entry, t)),
      ...consoleState.tasks.map((task) => consoleItem(task, t)),
    ],
    [consoleState.tasks, t, transcriptEntries]
  )
  const selected = items.find((item) => item.id === selectedId) ?? defaultItem(items)
  // 选中的是管道后面、还收输入的任务时，输入行写给它；否则起新命令。
  const lineInputTask =
    selected?.task?.status === 'running' &&
    selected.task.acceptsInput &&
    selected.task.channel !== 'pty'
      ? selected.task
      : null
  const canSubmit = lineInputTask ? true : !!consoleInput.trim() && !starting

  const select = useCallback((id: string): void => {
    setSelectedId(id)
    setFocusRequest((request) => request + 1)
  }, [])

  // 带着任务 id 打开或聚焦：选中它、把焦点给它的终端。
  useEffect(() => {
    if (focusTaskId) select(consoleItemId(focusTaskId))
  }, [activationRequest, focusTaskId, select])

  // 窗口关了：终端画在子窗里，一并释放。
  useEffect(() => () => releaseConsoleTerminals(), [])

  const showCommandError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current('commandConsole.commandFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )

  // 管道后面的任务没有终端可按：在输入行里按 Ctrl+C（没选中文字时）给它发中断。
  const handleInputKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>): void => {
      const input = event.currentTarget
      const selecting = input.selectionStart !== input.selectionEnd
      if (!lineInputTask || !event.ctrlKey || event.key.toLowerCase() !== 'c' || selecting) return
      event.preventDefault()
      void interruptChatCommandConsoleCommand(sessionId, lineInputTask.taskId)
        .then((interrupted) => {
          if (!interrupted.accepted && interrupted.status === 'running')
            messageLatest.current.open({
              title: tLatest.current('commandConsole.interruptFailed'),
              tone: 'warning',
            })
        })
        .catch(showCommandError)
    },
    [lineInputTask, messageLatest, sessionId, showCommandError, tLatest]
  )

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault()

      if (lineInputTask) {
        const text = consoleInput
        setConsoleInput('')
        try {
          const written = await sendChatCommandConsoleLine(sessionId, lineInputTask.taskId, text)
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
        select(consoleItemId(await runChatCommandConsoleCommand(sessionId, command)))
      } catch (error) {
        showCommandError(error)
      } finally {
        setStarting(false)
      }
    },
    [
      consoleInput,
      lineInputTask,
      messageLatest,
      select,
      sessionId,
      showCommandError,
      starting,
      tLatest,
    ]
  )

  return (
    <ChatCommandConsoleWindow
      activationRequest={activationRequest}
      title={t('commandConsole.title')}
      onClose={onClose}
    >
      <section className={styles.window} aria-label={t('commandConsole.title')}>
        <div className={styles.windowSafeArea} aria-hidden="true" />
        {/* 一条命令都没有时整个窗口只有一句提示，不留空白的左栏。 */}
        <div className={styles.body} data-empty={isEmpty(items)}>
          <nav className={styles.taskList} aria-label={t('commandConsole.taskListLabel')}>
            {items.map((item) => (
              <ChatCommandConsoleListItem
                key={item.id}
                item={item}
                selected={item.id === selected?.id}
                onSelect={select}
              />
            ))}
          </nav>
          <div className={styles.detail}>
            {selected?.task ? (
              <ChatCommandConsoleTaskPane
                key={selected.id}
                sessionId={sessionId}
                task={selected.task}
                focusRequest={focusRequest}
              />
            ) : selected?.entry ? (
              <ChatCommandConsoleRow
                key={`${selected.id}:${selected.entry.isRunning ? 'running' : 'idle'}`}
                entry={selected.entry}
                locale={locale}
                sessionId={sessionId}
              />
            ) : (
              <div className={styles.emptyState}>{t('commandConsole.noRecentCommands')}</div>
            )}
          </div>
        </div>
        <div className={styles.commandInputDock}>
          <form className={styles.commandInputForm} onSubmit={handleSubmit}>
            <TerminalWindowIcon size={14} className={styles.commandInputIcon} />
            <input
              className={styles.commandInput}
              value={consoleInput}
              disabled={starting}
              placeholder={t(
                lineInputTask
                  ? 'commandConsole.inputPlaceholder'
                  : 'commandConsole.commandPlaceholder'
              )}
              spellCheck={false}
              onChange={(event) => setConsoleInput(event.currentTarget.value)}
              onKeyDown={handleInputKeyDown}
            />
            <button
              type="submit"
              className={styles.commandInputSubmit}
              disabled={!canSubmit}
              aria-label={t(
                lineInputTask ? 'commandConsole.sendInput' : 'commandConsole.runCommand'
              )}
              title={t(lineInputTask ? 'commandConsole.sendInput' : 'commandConsole.runCommand')}
            >
              <ArrowUpIcon size={13} />
            </button>
          </form>
        </div>
      </section>
    </ChatCommandConsoleWindow>
  )
}
