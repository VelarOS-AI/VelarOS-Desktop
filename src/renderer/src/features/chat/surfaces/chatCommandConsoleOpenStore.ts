import { useSyncExternalStore } from 'react'

/**
 * 命令台窗口位 —— **触发按钮与窗口入口分居两处，只能靠一个共享位接上**。
 *
 * 按钮在顶栏右上角的「⋯」溢出菜单里（那是所有低频入口的家），窗口入口挂在 ChatPage
 * （只有那里拿得到会话消息、项目根这些入参）。菜单一关，它的浮层整棵子树就卸载了——
 * 如果开合位跟着按钮走，用户点开命令台、菜单收起，命令台会当场消失。
 *
 * 所以位在模块里，两边各读各的：菜单发“打开/聚焦”请求，ChatPage 承载窗口。
 * activationRequest 每次请求都会递增，窗口已打开时也能收到并聚焦；会话切换时仍由 ChatPage
 * 负责关掉，避免上一条会话的命令串入当前窗口。
 */
interface ChatCommandConsoleWindowState {
  open: boolean
  activationRequest: number
}

const ClosedWindowState: ChatCommandConsoleWindowState = { open: false, activationRequest: 0 }
let state = ClosedWindowState
const listeners = new Set<() => void>()

export function setChatCommandConsoleOpen(open: boolean): void {
  if (open === state.open) return

  state = { ...state, open }
  for (const listener of listeners) listener()
}

export function requestChatCommandConsoleOpen(): void {
  state = { open: true, activationRequest: state.activationRequest + 1 }
  for (const listener of listeners) listener()
}

function useChatCommandConsoleWindowState(): ChatCommandConsoleWindowState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
    () => ClosedWindowState
  )
}

export function useChatCommandConsoleOpen(): boolean {
  return useChatCommandConsoleWindowState().open
}

export { useChatCommandConsoleWindowState }
