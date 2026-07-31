/**
 * 会话的执行体绑定（外部智能体引擎）——**全仓唯一一份选择器**。
 *
 * 权威源是分组的 `executionBinding`（主进程从分组注册表文件读），不是会话字段：同一分组下的
 * 所有成员共用同一个执行体。此前这段选择逻辑只在工作区舞台外壳里内联一份，输入区也要用时抄
 * 第二份就会分家——两处对「这条会话由谁执行」给不同答案，界面上表现为「顶栏说是外部引擎、
 * 输入区却在配 Velar 的模型」。
 *
 * ## 绑定与启用门是两件事，**刻意不合并**
 * 绑定答「谁执行这条会话」（永远是注册表说的那个引擎，主进程的发送路由只读它）；启用门答
 * 「引擎现在能不能跑」。把门合进绑定看着能少写一行，实际是让这个选择器**说谎**：门关着时它会
 * 回「没有引擎」，而主进程照旧把这条会话路由给引擎协调器并抛「未启用」——于是界面给出一套用
 * 不上的控件，用户打完字才撞墙。
 *
 * 所以两格并列，调用方按自己要回答的问题各取所需：
 *  - Velar 专属控件要不要让位、舞台归不归引擎 → 看**绑定**；
 *  - 引擎能力要不要问、输入区能不能发 → 还要看**门**。
 */
import { toNullable } from '@velaros-ai/core'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import type { ChatFolderExecutionBinding } from '@hooks/chat/runtime/models/chatTypes'

export function useSessionEngineBinding(sessionId: string): Nullable<ChatFolderExecutionBinding> {
  return useChatStore((state) =>
    toNullable(
      state.chat.folders.find((folder) => folder.memberSessionIds.includes(sessionId))
        ?.executionBinding
    )
  )
}

/**
 * 引擎启用门（设置→系统→外部智能体引擎）的**唯一读法**。
 *
 * 门关着时主进程让所有引擎通道抛「未启用」、协调器直接拒发，所以问能力声明这一跳也不必发出去。
 * 聊天各面此前各自内联 `advancedRuntime.config.agentEnginesEnabled`，收进这里是为了让「门」
 * 和「绑定」在同一处被看见——两者的差别正是上一版栽的地方。
 */
export function useAgentEnginesEnabled(): boolean {
  const { advancedRuntime } = useSystemConfig()
  return advancedRuntime.config.agentEnginesEnabled
}
