// 独立命令台窗口：当前会话的控制台任务、终端、行输入与进程终止。
// sessionId 参与提交闭包与授权；终端随窗口释放，重开后按输出游标恢复。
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
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp'
import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { StopIcon } from '@phosphor-icons/react/dist/csr/Stop'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { isEmpty, toNullable } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

import {
  interruptChatCommandConsoleCommand,
  runChatCommandConsoleCommand,
  sendChatCommandConsoleLine,
  useChatCommandConsoleSessionState,
} from './chatCommandConsoleRuntime'
import { type ChatCommandConsoleTask } from './ChatCommandConsoleState'
import { ChatCommandConsoleTerminal } from './ChatCommandConsoleTerminal'
import { ChatCommandConsoleWindow } from './ChatCommandConsoleWindow'
import { releaseConsoleTerminals } from './consoleTerminals'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

type Translate = ReturnType<typeof useStableGlobalMessageTranslate>['t']

interface ChatCommandConsoleSurfaceProps {
  activationRequest: number
  /** 打开或聚焦时要选中的控制台任务。 */
  focusTaskId: Nullable<string>
  sessionId: string
  onClose: () => void
}

/** 条目此刻的状态类别：收输入、在跑、成功、失败、不明；失败的状态文字标红，没指定时选中最新一条收输入的。 */
type ChatCommandConsoleTone = 'input' | 'running' | 'success' | 'error' | 'idle'

/** 左边列表里的一条控制台任务。 */
interface ChatCommandConsoleItem {
  id: string
  source: 'agent' | 'human'
  command: string
  tone: ChatCommandConsoleTone
  statusLabel: string
  task: ChatCommandConsoleTask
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
  }
}

/** 没指定选哪条时：最新一条还收输入的，再没有就最新一条。 */
function defaultItem(items: readonly ChatCommandConsoleItem[]): Nullable<ChatCommandConsoleItem> {
  return toNullable(items.findLast((item) => item.tone === 'input') ?? items.at(-1))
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

export function ChatCommandConsoleSurface({
  activationRequest,
  focusTaskId,
  sessionId,
  onClose,
}: ChatCommandConsoleSurfaceProps): ReactElement {
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [consoleInput, setConsoleInput] = useState('')
  const [starting, setStarting] = useState(false)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const consoleState = useChatCommandConsoleSessionState(sessionId)
  const items = useMemo(
    () => consoleState.tasks.map((task) => consoleItem(task, t)),
    [consoleState.tasks, t]
  )
  const selected = items.find((item) => item.id === selectedId) ?? defaultItem(items)
  // 选中的是管道后面、还收输入的任务时，输入行写给它；否则起新命令。
  const lineInputTask =
    selected?.task.status === 'running' &&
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
            {selected ? (
              <ChatCommandConsoleTaskPane
                key={selected.id}
                sessionId={sessionId}
                task={selected.task}
                focusRequest={focusRequest}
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
