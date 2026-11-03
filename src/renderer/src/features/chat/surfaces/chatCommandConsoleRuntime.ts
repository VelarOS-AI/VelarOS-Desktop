import { useEffect, useSyncExternalStore } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'
import type { ShellConsoleControlResult } from '@velaros-ai/velaros/execution/contracts'

import { rendererIpc } from '@/ipc'

import {
  type ChatCommandConsoleSessionState,
  ChatCommandConsoleStateStore,
  EmptyChatCommandConsoleSessionState,
} from './ChatCommandConsoleState'
import { deliverConsoleOutput, echoConsoleInput } from './consoleTerminals'

const HistoryLimit = 100

const log = Log.tag('CommandConsole')
const stateStore = new ChatCommandConsoleStateStore(HistoryLimit)

/** 在命令台跑一条命令：主进程在会话的执行根里把它起成带控制台的后台任务；返回任务 id，命令台选中它。 */
async function runChatCommandConsoleCommand(sessionId: string, command: string): Promise<string> {
  const started = Result.unwrap(await rendererIpc.chat.startConsoleCommand({ sessionId, command }))
  stateStore.track(sessionId, started.task, 'human', started.shell)
  return started.task.id
}

/** 把一行输入写给管道后面的命令，末尾补回车；写进去了就把这一行补进它的终端（管道不回显）。 */
async function sendChatCommandConsoleLine(
  sessionId: string,
  taskId: string,
  text: string
): Promise<ShellConsoleControlResult> {
  const written = Result.unwrap(
    await rendererIpc.chat.writeConsoleInput({ sessionId, taskId, text })
  )
  if (written.accepted) echoConsoleInput(taskId, text)
  return written
}

/** 给正在跑的命令发 Ctrl+C。 */
async function interruptChatCommandConsoleCommand(
  sessionId: string,
  taskId: string
): Promise<ShellConsoleControlResult> {
  return Result.unwrap(await rendererIpc.chat.interruptConsole({ sessionId, taskId }))
}

/** 对一遍会话里带控制台的任务：新起的登记（包括 Agent 起的交互式命令），已知的更新状态。 */
async function syncTasks(sessionId: string): Promise<void> {
  const listedAt = Date.now()
  const listed = await rendererIpc.chat.listBackgroundTasks(sessionId, { limit: HistoryLimit })
  if (!listed.ok) {
    log.debug('列出控制台任务失败', { sessionId, error: listed.error })
    return
  }
  stateStore.sync(sessionId, listed.data, listedAt)
}

/** 命令台打开期间：跟着任务的起停对状态，主进程推来的新输出直送各自的终端。 */
function useChatCommandConsoleSessionState(sessionId: string): ChatCommandConsoleSessionState {
  const state = useSyncExternalStore(
    stateStore.subscribe,
    () => stateStore.getSessionState(sessionId),
    () => EmptyChatCommandConsoleSessionState
  )

  useEffect(() => {
    void syncTasks(sessionId)
    return rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (event.sessionId === sessionId) void syncTasks(sessionId)
    })
  }, [sessionId])

  useEffect(() => rendererIpc.chat.onConsoleOutput(deliverConsoleOutput), [])

  return state
}

export {
  interruptChatCommandConsoleCommand,
  runChatCommandConsoleCommand,
  sendChatCommandConsoleLine,
  useChatCommandConsoleSessionState,
}
