import { useSyncExternalStore } from 'react'

/**
 * 命令台窗口位 —— **触发按钮与窗口入口分居两处，只能靠一个共享位接上**。
 *
 * 按钮在顶栏右上角的「⋯」溢出菜单里（那是所有低频入口的家），窗口入口挂在 ChatPage
 * （只有那里拿得到会话消息、项目根这些入参）。菜单一关，它的浮层整棵子树就卸载了——
 * 如果开合位跟着按钮走，用户点开命令台、菜单收起，命令台会当场消失。
 *
 * 所以位在模块里，两边各读各的：菜单发“打开/聚焦”请求，ChatPage 承载窗口。
 * activationRequest 每次请求都会递增，窗口已打开时也能收到并聚焦；带了 focusTaskId 就选中那条任务。
 * 会话切换时仍由 ChatPage 负责关掉，避免上一条会话的命令串入当前窗口。
 *
 * 另记当前会话有几条命令还开着控制台收输入，菜单入口据此挂角标。
 */
interface ChatCommandConsoleWindowState {
  open: boolean
  activationRequest: number
  /** 打开或聚焦时要选中的控制台任务。 */
  focusTaskId: Nullable<string>
  /** 当前会话里还在跑、收输入的控制台任务条数。 */
  awaitingInput: number
}

const ClosedWindowState: ChatCommandConsoleWindowState = {
  open: false,
  activationRequest: 0,
  focusTaskId: null,
  awaitingInput: 0,
}
let state = ClosedWindowState
const listeners = new Set<() => void>()

function publish(next: ChatCommandConsoleWindowState): void {
  state = next
  for (const listener of listeners) listener()
}

export function setChatCommandConsoleOpen(open: boolean): void {
  if (open === state.open) return

  publish({ ...state, open })
}

/** 打开命令台（已开就聚焦）；给了任务 id 就选中它。 */
export function requestChatCommandConsoleOpen(focusTaskId: Nullable<string> = null): void {
  publish({ ...state, open: true, activationRequest: state.activationRequest + 1, focusTaskId })
}

export function setChatCommandConsoleAwaitingInput(awaitingInput: number): void {
  if (awaitingInput === state.awaitingInput) return

  publish({ ...state, awaitingInput })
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

export function useChatCommandConsoleAwaitingInput(): number {
  return useChatCommandConsoleWindowState().awaitingInput
}

export { useChatCommandConsoleWindowState }
