/**
 * 命令台窗口开着期间，每条控制台任务一个 xterm。输出直写 xterm、不经 React 状态；实例活到窗口关掉为止，
 * 在任务之间切换只是把它的 DOM 摘下再挂回去，滚回历史与光标都还在。
 *
 * 输出有两条来路，量的是同一把尺子（Platform 控制台缓冲的 cursor）：
 * - 实例一建好就按 cursor 回头读一遍，补上窗口打开之前的输出（缓冲区只留末尾一段，挤掉的如实说一句）；
 * - 之后主进程推来的新输出按 cursor 接上，重复的丢掉，对不上（中间缺了一段）就再回头读。
 * 回头读的时候推来的先攒着，读完再按 cursor 接。
 */
import type { SystemConsoleOutputEvent } from '@velaros/ipc'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'
import type {
  ShellConsoleChannel,
  ShellConsoleControlResult,
} from '@velaros-ai/velaros/execution/contracts'

import { rendererIpc } from '@/ipc'

import '@xterm/xterm/css/xterm.css'

const log = Log.tag('ConsoleTerminals')

/** 一条控制台任务在命令台里的终端。 */
interface ConsoleTerminal {
  terminal: Terminal
  fit: FitAddon
}

interface ConsoleTerminalOptions {
  sessionId: string
  taskId: string
  channel: ShellConsoleChannel
  fontFamily: string
  /** 写进终端的两句说明：缓冲区挤掉了多少字符、输出已经读不到了。 */
  notices: { dropped: (count: number) => string; unavailable: string }
  onOpenLink: (url: string) => void
  onInputRejected: (result: ShellConsoleControlResult) => void
  onInputError: (error: unknown) => void
}

interface ConsoleTerminalEntry extends ConsoleTerminal {
  options: ConsoleTerminalOptions
  webgl: Nullable<WebglAddon>
  opened: boolean
  /** 已经写进终端的位置。 */
  cursor: number
  /** 正在回头读；这期间推来的输出先攒着。 */
  catchingUp: boolean
  queued: SystemConsoleOutputEvent[]
  /** 按键一笔一笔按顺序写：前一笔回来了才写下一笔。 */
  writes: Promise<void>
  /** 读不到了（应用重启过、任务被清出任务表）只说一次。 */
  unavailable: boolean
  disposed: boolean
}

const entries = new Map<string, ConsoleTerminalEntry>()

/** 暗色的一行说明，和程序自己的输出区分开。 */
function dimLine(text: string): string {
  return `\u001b[2m${text}\u001b[22m\r\n`
}

function reportUnavailable(entry: ConsoleTerminalEntry, error: unknown): void {
  log.caught('Failed to read console output', error, { taskId: entry.options.taskId })
  if (entry.disposed || entry.unavailable) return
  entry.unavailable = true
  entry.terminal.write(dimLine(entry.options.notices.unavailable))
}

/** 回头读一遍：从已经写到的位置读到现在，写进终端，再把攒着的推送按 cursor 接上。 */
async function catchUp(entry: ConsoleTerminalEntry): Promise<void> {
  if (entry.catchingUp || entry.disposed) return
  entry.catchingUp = true
  const { sessionId, taskId, notices } = entry.options
  try {
    const read = await rendererIpc.chat.readConsoleOutput({
      sessionId,
      taskId,
      cursor: entry.cursor,
    })
    if (entry.disposed) return
    if (read.ok) {
      if (read.data.droppedChars > 0)
        entry.terminal.write(dimLine(notices.dropped(read.data.droppedChars)))
      entry.terminal.write(read.data.text)
      entry.cursor = Math.max(entry.cursor, read.data.cursor)
    } else reportUnavailable(entry, read.error)
  } catch (error) {
    reportUnavailable(entry, error)
  } finally {
    entry.catchingUp = false
    const queued = entry.queued.splice(0)
    if (!entry.disposed) for (const event of queued) applyOutput(entry, event)
  }
}

/** 接上推来的一段：已经写过的丢掉，正好接得上就写，中间缺了一段就回头读（读到的包含这一段）。 */
function applyOutput(entry: ConsoleTerminalEntry, event: SystemConsoleOutputEvent): void {
  if (entry.disposed) return
  if (entry.catchingUp) {
    entry.queued.push(event)
    return
  }
  if (event.cursor <= entry.cursor) return
  const start = event.cursor - event.text.length
  if (start > entry.cursor) {
    void catchUp(entry)
    return
  }
  entry.terminal.write(event.text.slice(entry.cursor - start))
  entry.cursor = event.cursor
}

/** 把按键原样送进终端：一笔写完再写下一笔，快速连打也不乱序。 */
function sendKeys(entry: ConsoleTerminalEntry, data: string): void {
  const { sessionId, taskId } = entry.options
  entry.writes = entry.writes
    .then(async () => {
      if (entry.disposed) return
      const written = Result.unwrap(
        await rendererIpc.chat.writeConsoleInput({ sessionId, taskId, text: data, submit: false })
      )
      if (!entry.disposed && !written.accepted) entry.options.onInputRejected(written)
    })
    .catch((error: unknown) => {
      log.caught('Failed to write console input', error, { sessionId, taskId })
      if (!entry.disposed) entry.options.onInputError(error)
    })
}

/**
 * 取一条任务的终端，没有就建：真终端（pty）收按键、跟着尺寸走；管道后面的只显示输出（程序只写 \n，按 \r\n 显示），
 * 输入走命令台底部的输入行。建好就回头读一遍补上历史。
 */
export function acquireConsoleTerminal(options: ConsoleTerminalOptions): ConsoleTerminal {
  const existing = entries.get(options.taskId)
  if (existing) {
    existing.options = options
    return existing
  }

  const pty = options.channel === 'pty'
  const terminal = new Terminal({
    allowProposedApi: true,
    cursorBlink: pty,
    cursorStyle: 'bar',
    disableStdin: !pty,
    fontFamily: options.fontFamily,
    fontSize: 12,
    lineHeight: 1.25,
    scrollback: 5_000,
    convertEol: !pty,
    macOptionIsMeta: false,
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  // 中日韩与 emoji 按 Unicode 11 算宽度，否则中文会挤成半格、光标错位。
  terminal.loadAddon(new Unicode11Addon())
  terminal.unicode.activeVersion = '11'
  const entry: ConsoleTerminalEntry = {
    terminal,
    fit,
    options,
    webgl: null,
    opened: false,
    cursor: 0,
    catchingUp: false,
    queued: [],
    writes: Promise.resolve(),
    unavailable: false,
    disposed: false,
  }
  terminal.loadAddon(new WebLinksAddon((_event, uri) => entry.options.onOpenLink(uri)))
  if (pty) {
    terminal.onData((data) => sendKeys(entry, data))
    terminal.onBinary((data) => sendKeys(entry, data))
    terminal.onResize(({ cols, rows }) => {
      const { sessionId, taskId } = entry.options
      if (!terminal.options.disableStdin)
        void rendererIpc.chat
          .resizeConsole({ sessionId, taskId, cols, rows })
          .then((result) => Result.unwrap(result))
          .catch((error: unknown) => log.caught('Failed to resize console', error, { taskId }))
    })
  }
  entries.set(options.taskId, entry)
  void catchUp(entry)
  return entry
}

/** 第一次挂进容器时打开 xterm（能拿到 WebGL 就用它画）；之后只是把已有的 DOM 挂回去。 */
export function mountConsoleTerminal(taskId: string, container: HTMLElement): void {
  const entry = entries.get(taskId)
  if (!entry) return
  if (!entry.opened) {
    entry.opened = true
    entry.terminal.open(container)
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => {
        webgl.dispose()
        entry.webgl = null
      })
      entry.terminal.loadAddon(webgl)
      entry.webgl = webgl
    } catch (error) {
      // WebGL 拿不到上下文（显卡、上下文数上限、子窗里起不来）就用 DOM 渲染器，功能一样。
      log.debug('终端改用 DOM 渲染', { taskId, error })
    }
    return
  }
  const element = entry.terminal.element
  if (element && element.parentElement !== container) container.append(element)
}

/** 切到别的任务：摘下 DOM，实例和它的输出都留着。 */
export function unmountConsoleTerminal(taskId: string): void {
  entries.get(taskId)?.terminal.element?.remove()
}

/** 任务还收不收按键：进程结束后终端只读。 */
export function setConsoleTerminalInput(taskId: string, enabled: boolean): void {
  const entry = entries.get(taskId)
  if (entry?.options.channel === 'pty') entry.terminal.options.disableStdin = !enabled
}

export function focusConsoleTerminal(taskId: string): void {
  entries.get(taskId)?.terminal.focus()
}

/** 管道后面的进程不回显：命令台把写进去的这一行补进终端。 */
export function echoConsoleInput(taskId: string, text: string): void {
  entries.get(taskId)?.terminal.write(`${text}\n`)
}

/** 主进程推来的新输出：只有已经建了终端的任务要，其余的等打开时回头读。 */
export function deliverConsoleOutput(event: SystemConsoleOutputEvent): void {
  const entry = entries.get(event.taskId)
  if (entry) applyOutput(entry, event)
}

/** 命令台窗口关了：终端画在那个窗口里，一并释放；重开时重建并回头读。 */
export function releaseConsoleTerminals(): void {
  for (const entry of entries.values()) {
    entry.disposed = true
    entry.webgl?.dispose()
    entry.terminal.dispose()
  }
  entries.clear()
}
