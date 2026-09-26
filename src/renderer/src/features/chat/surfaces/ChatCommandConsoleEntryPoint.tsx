import { lazy, type ReactElement, Suspense, useEffect } from 'react'

import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'

import {
  requestChatCommandConsoleOpen,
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

/** 这批刚起来的任务里有没有等用户输入的：交互式命令带控制台，进程还开着就收输入。 */
async function hasTaskAwaitingInput(
  sessionId: string,
  taskIds: readonly string[]
): Promise<boolean> {
  const lists = await Promise.all(
    taskIds.map((taskId) => rendererIpc.chat.listBackgroundTasks(sessionId, { taskId }))
  )
  return lists.some(
    (listed) => listed.ok && listed.data.some((task) => !!task.console?.acceptsInput)
  )
}

/**
 * PERF GUARD: 常驻入口只保留窗口位，外加一个「任务起来了」的监听：Agent 起了等用户输入的交互式命令时
 * 打开命令台（已经开着就聚焦），用户在那里打字。命令详情、输出读取与原生子窗在首次打开后加载。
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

  // 只认当前会话里新起来的任务；查任务的回执晚于会话切换到达时不再开窗，免得把别的会话的命令台打开。
  useEffect(() => {
    let current = true
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (event.changeKind !== 'recorded' || event.sessionId !== sessionId) return
      void hasTaskAwaitingInput(sessionId, event.taskIds).then((awaiting) => {
        if (current && awaiting) requestChatCommandConsoleOpen()
      })
    })
    return () => {
      current = false
      unsubscribe()
    }
  }, [sessionId])

  if (!windowState.open) return null

  return (
    <Suspense fallback={null}>
      <LazyChatCommandConsoleSurface
        activationRequest={windowState.activationRequest}
        messages={messages}
        sessionId={sessionId}
        onClose={() => setChatCommandConsoleOpen(false)}
      />
    </Suspense>
  )
}
