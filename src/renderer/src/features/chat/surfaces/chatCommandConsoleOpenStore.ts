import { useSyncExternalStore } from 'react'

/**
 * 顶栏切换命令台开合，聊天工作台持有窗口及其会话资源。
 * activationRequest 每次请求都会递增，窗口已打开时也能收到并聚焦；带了 focusTaskId 就选中那条任务。
 * 会话切换时仍由 ChatPage 负责关掉，避免上一条会话的命令串入当前窗口。
 *
 * 当前会话仍在收输入的命令数用于顶栏状态提示。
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

export function toggleChatCommandConsole(): void {
  if (state.open) setChatCommandConsoleOpen(false)
  else requestChatCommandConsoleOpen()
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
