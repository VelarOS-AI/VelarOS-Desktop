import { lazy, type ReactElement, Suspense, useEffect } from 'react'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import type { ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

import {
  requestChatCommandConsoleOpen,
  setChatCommandConsoleAwaitingInput,
  setChatCommandConsoleOpen,
  useChatCommandConsoleWindowState,
} from './chatCommandConsoleOpenStore'

const LazyChatCommandConsoleSurface = lazy(async () =>
  import('./ChatCommandConsoleSurface').then((module) => ({
    default: module.ChatCommandConsoleSurface,
  }))
)

interface ChatCommandConsoleEntryPointProps {
  messages: ChatMessage[]
  sessionId: string
}

/** 还在跑、开着控制台收输入的任务：交互式命令带控制台，进程还开着就收输入。 */
function awaitingInput(tasks: readonly SystemBackgroundTaskRecord[]): SystemBackgroundTaskRecord[] {
  return tasks.filter((task) => task.status === 'running' && !!task.console?.acceptsInput)
}

/**
 * PERF GUARD: 常驻入口只保留窗口位，外加一个后台任务起停的监听：Agent 起了等用户输入的交互式命令时
 * 打开命令台（已经开着就聚焦）并选中它，用户在它的终端里打字；同时数当前会话还有几条收输入，菜单入口挂角标。
 * 命令详情、终端与原生子窗在首次打开后加载。
 * 不要让 ChatPage 直接渲染 ChatCommandConsoleSurface，否则关闭状态也会加载完整命令台。
 *
 * 触发按钮**只有一份**，在顶栏的「⋯」溢出菜单里（`ChatTopBarOverflowMenu`）。它与本组件
 * 隔着一整棵浮层子树，因此窗口位住在模块级 store 里，不在这里 useState——见
 * `chatCommandConsoleOpenStore` 的判决。
 */
export function ChatCommandConsoleEntryPoint({
  messages,
  sessionId,
}: ChatCommandConsoleEntryPointProps): Nullable<ReactElement> {
  const windowState = useChatCommandConsoleWindowState()

  // 开合位是模块级的，会话切换时不会自己复位：面板里装的是上一条会话的命令，留着就是串台。
  useEffect(() => () => setChatCommandConsoleOpen(false), [sessionId])

  // 只认当前会话的任务；查任务的回执晚于会话切换到达时作废，免得把别的会话的命令台打开、角标记错。
  useEffect(() => {
    let current = true
    const refresh = async (recorded: readonly string[]): Promise<void> => {
      const listed = await rendererIpc.chat.listBackgroundTasks(sessionId, { onlyRunning: true })
      if (!current || !listed.ok) return
      const awaiting = awaitingInput(listed.data)
      setChatCommandConsoleAwaitingInput(awaiting.length)
      const started = awaiting.find((task) => recorded.includes(task.id))
      if (started) requestChatCommandConsoleOpen(started.id)
    }
    void refresh([])
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (event.sessionId === sessionId)
        void refresh(event.changeKind === 'recorded' ? event.taskIds : [])
    })
    return () => {
      current = false
      unsubscribe()
      setChatCommandConsoleAwaitingInput(0)
    }
  }, [sessionId])

  if (!windowState.open) return null

  return (
    <Suspense fallback={null}>
      <LazyChatCommandConsoleSurface
        activationRequest={windowState.activationRequest}
        focusTaskId={windowState.focusTaskId}
        messages={messages}
        sessionId={sessionId}
        onClose={() => setChatCommandConsoleOpen(false)}
      />
    </Suspense>
  )
}
