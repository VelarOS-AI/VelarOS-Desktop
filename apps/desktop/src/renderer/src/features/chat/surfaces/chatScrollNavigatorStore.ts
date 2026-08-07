import { useSyncExternalStore } from 'react'

/**
 * 侧边聊天里滚动导航栏的显隐位 —— **只服务于自带头部的宿主**。
 *
 * 判决：导航栏本身改成常驻（原来窄栏下会自动缩到右边缘外面半隐藏，正文照样被压），
 * 显隐改由用户明说。开关放在「属于这段对话」的那条头部里——浏览器空间的侧边聊天有，
 * 主聊天页没有（它的顶栏是整个应用的，不是这段对话的），所以主聊天页恒显示、不给开关。
 *
 * 位放在模块里而不是 `BrowserLinkedChatPane` 的 state：按钮在头部，导航栏在头部下面那棵
 * 已经拼好的 `chatPane` 节点里，头部够不到它。侧边面板与浮窗互斥，一个位够用。
 */
let sideChatNavigatorHidden = false
const listeners = new Set<() => void>()

export function toggleSideChatScrollNavigator(): void {
  sideChatNavigatorHidden = !sideChatNavigatorHidden
  for (const listener of listeners) listener()
}

export function useSideChatScrollNavigatorHidden(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => sideChatNavigatorHidden,
    () => false
  )
}
