import { lazy, type ReactElement, Suspense, useEffect } from 'react'

import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'

import {
  setChatCommandConsoleOpen,
  useChatCommandConsoleWindowState,
} from './chatCommandConsoleOpenStore'

const LazyChatCommandConsoleSurface = lazy(async () =>
  import('./ChatCommandConsoleSurface').then((module) => ({
    default: module.ChatCommandConsoleSurface,
  }))
)

interface ChatCommandConsoleEntryPointProps {
  activeProjectRootPath: Nullable<string>
  messages: ChatMessage[]
  sessionId: string
  sessionRootPath: Nullable<string>
}

/**
 * PERF GUARD: 常驻入口只保留窗口位；命令详情、后台任务订阅与原生子窗在首次打开后加载。
 * 不要让 ChatPage 直接渲染 ChatCommandConsoleSurface，否则关闭状态也会加载完整命令台。
 *
 * 触发按钮**只有一份**，在顶栏的「⋯」溢出菜单里（`ChatTopBarOverflowMenu`）。它与本组件
 * 隔着一整棵浮层子树，因此窗口位住在模块级 store 里，不在这里 useState——见
 * `chatCommandConsoleOpenStore` 的判决。
 */
export function ChatCommandConsoleEntryPoint({
  activeProjectRootPath,
  messages,
  sessionId,
  sessionRootPath,
}: ChatCommandConsoleEntryPointProps): Nullable<ReactElement> {
  const windowState = useChatCommandConsoleWindowState()

  // 开合位是模块级的，会话切换时不会自己复位：面板里装的是上一条会话的命令，留着就是串台。
  useEffect(() => () => setChatCommandConsoleOpen(false), [sessionId])

  if (!windowState.open) return null

  return (
    <Suspense fallback={null}>
      <LazyChatCommandConsoleSurface
        activationRequest={windowState.activationRequest}
        activeProjectRootPath={activeProjectRootPath}
        messages={messages}
        sessionId={sessionId}
        sessionRootPath={sessionRootPath}
        onClose={() => setChatCommandConsoleOpen(false)}
      />
    </Suspense>
  )
}
