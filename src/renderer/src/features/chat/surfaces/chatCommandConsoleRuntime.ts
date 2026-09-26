import { useEffect, useSyncExternalStore } from 'react'
import { Log, optionalWhen } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'
import type { ShellConsoleControlResult } from '@velaros-ai/velaros/shell/contracts'

import { useInterval } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  type ChatCommandConsoleSessionState,
  type ChatCommandConsoleTask,
  ChatCommandConsoleStateStore,
  EmptyChatCommandConsoleSessionState,
} from './ChatCommandConsoleState'

/** 有命令在跑时多久读一次输出。 */
const ReadIntervalMs = 200
const HistoryLimit = 100

const log = Log.tag('CommandConsole')
const stateStore = new ChatCommandConsoleStateStore(HistoryLimit)
/** 正在读输出的任务：上一次读还没回来就不再发，免得同一段读两遍。 */
const reading = new Set<string>()

/** 在命令台跑一条命令：主进程在会话的执行根里把它起成带控制台的后台任务。 */
async function runChatCommandConsoleCommand(sessionId: string, command: string): Promise<void> {
  const started = Result.unwrap(await rendererIpc.chat.startConsoleCommand({ sessionId, command }))
  stateStore.track(sessionId, started.task, 'human', started.shell)
}

/** 把一行输入写给正在跑的命令，末尾补回车；写进去了就把这一行回显到输出里（管道不会自己回显）。 */
async function sendChatCommandConsoleInput(
  sessionId: string,
  taskId: string,
  text: string
): Promise<ShellConsoleControlResult> {
  const written = Result.unwrap(
    await rendererIpc.chat.writeConsoleInput({ sessionId, taskId, text })
  )
  if (written.accepted) stateStore.echoInput(sessionId, taskId, text)
  return written
}

/** 给正在跑的命令发 Ctrl+C。 */
async function interruptChatCommandConsoleCommand(
  sessionId: string,
  taskId: string
): Promise<ShellConsoleControlResult> {
  return Result.unwrap(await rendererIpc.chat.interruptConsole({ sessionId, taskId }))
}

/** 读一条任务从上次位置起的输出。 */
async function readTask(sessionId: string, task: ChatCommandConsoleTask): Promise<void> {
  if (reading.has(task.taskId)) return
  reading.add(task.taskId)
  try {
    const read = await rendererIpc.chat.readConsoleOutput({
      sessionId,
      taskId: task.taskId,
      cursor: task.cursor,
    })
    if (read.ok) stateStore.applyOutput(sessionId, task.taskId, task.cursor, read.data)
    else {
      log.debug('读控制台输出失败', { taskId: task.taskId, error: read.error })
      stateStore.markUnavailable(sessionId, task.taskId)
    }
  } finally {
    reading.delete(task.taskId)
  }
}

/** 找出会话里带控制台的任务（包括 Agent 起的交互式命令），新登记的先读一遍输出。 */
async function discoverTasks(sessionId: string): Promise<void> {
  const listed = await rendererIpc.chat.listBackgroundTasks(sessionId, { limit: HistoryLimit })
  if (!listed.ok) {
    log.debug('列出控制台任务失败', { sessionId, error: listed.error })
    return
  }
  const added = new Set<string>()
  for (const task of listed.data)
    if (task.console && stateStore.track(sessionId, task, 'agent')) added.add(task.id)
  await Promise.all(
    stateStore
      .getSessionState(sessionId)
      .tasks.filter((task) => added.has(task.taskId))
      .map((task) => readTask(sessionId, task))
  )
}

/** 命令台打开期间：跟着任务变更找新的控制台任务，并持续读在跑的那些的输出。 */
function useChatCommandConsoleSessionState(sessionId: string): ChatCommandConsoleSessionState {
  const state = useSyncExternalStore(
    stateStore.subscribe,
    () => stateStore.getSessionState(sessionId),
    () => EmptyChatCommandConsoleSessionState
  )
  const running = state.tasks.some((task) => task.status === 'running')

  useEffect(() => {
    void discoverTasks(sessionId)
    return rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (event.sessionId === sessionId) void discoverTasks(sessionId)
    })
  }, [sessionId])

  useInterval(
    () => {
      for (const task of stateStore.getSessionState(sessionId).tasks)
        if (task.status === 'running') void readTask(sessionId, task)
    },
    optionalWhen(running, ReadIntervalMs)
  )

  return state
}

export {
  interruptChatCommandConsoleCommand,
  runChatCommandConsoleCommand,
  sendChatCommandConsoleInput,
  useChatCommandConsoleSessionState,
}
