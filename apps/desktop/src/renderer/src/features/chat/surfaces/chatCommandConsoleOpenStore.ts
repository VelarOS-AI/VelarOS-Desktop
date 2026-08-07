import { useSyncExternalStore } from 'react'

/**
 * 命令台的开合位 —— **触发按钮与面板本体分居两处，只能靠一个共享位接上**。
 *
 * 按钮在顶栏右上角的「⋯」溢出菜单里（那是所有低频入口的家），面板本体挂在 ChatPage
 * （只有那里拿得到会话消息、项目根这些入参）。菜单一关，它的浮层整棵子树就卸载了——
 * 如果开合位跟着按钮走，用户点开命令台、菜单收起，命令台会当场消失。
 *
 * 所以位在模块里，两边各读各的：菜单只写，ChatPage 只读。
 * 会话切换时由 ChatPage 负责关掉（面板内容属于上一条会话）。
 */
let commandConsoleOpen = false
const listeners = new Set<() => void>()

export function setChatCommandConsoleOpen(open: boolean): void {
  if (open === commandConsoleOpen) return

  commandConsoleOpen = open
  for (const listener of listeners) listener()
}

export function toggleChatCommandConsoleOpen(): void {
  setChatCommandConsoleOpen(!commandConsoleOpen)
}

export function useChatCommandConsoleOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => commandConsoleOpen,
    () => false
  )
}
