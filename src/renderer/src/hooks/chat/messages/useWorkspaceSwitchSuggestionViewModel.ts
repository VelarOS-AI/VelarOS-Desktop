import { useEffect, useState } from 'react'

import type { ContentBlock } from '@velaros/core/types'

import { useLockFn } from '@hooks/generic'

/**
 * 批准切换工作区事件：agent 不直接切后端根，approve() 派发此事件，由 chat 运行时
 * （useChat）监听并把前台工作区切到目标项目工作区（没有则新建，起全新 agent 循环）。
 */
export const WorkspaceSwitchApprovedEventName = 'velaros:workspace-switch-approved'

type WorkspaceSwitchSuggestion = Extract<
  ContentBlock,
  { type: 'workspace-switch-suggestion' }
>['suggestion']

export type WorkspaceSwitchSuggestionStatus = 'idle' | 'switching' | 'done' | 'rejected'

interface UseWorkspaceSwitchSuggestionViewModelOptions {
  sessionId: string
  suggestion: WorkspaceSwitchSuggestion
}

export interface UseWorkspaceSwitchSuggestionViewModelReturn {
  approve: () => Promise<void>
  reject: () => void
  status: WorkspaceSwitchSuggestionStatus
}

export function useWorkspaceSwitchSuggestionViewModel({
  sessionId,
  suggestion,
}: UseWorkspaceSwitchSuggestionViewModelOptions): UseWorkspaceSwitchSuggestionViewModelReturn {
  const [status, setStatus] = useState<WorkspaceSwitchSuggestionStatus>('idle')

  useEffect(() => {
    setStatus('idle')
  }, [sessionId, suggestion.path])

  const approve = useLockFn(async (): Promise<void> => {
    if (status !== 'idle') return

    const targetPath = suggestion.path
    setStatus('switching')

    // agent 不直接切后端根：批准 = 让前台工作区切到目标项目工作区（没有则新建，起全新 agent 循环）；
    // 若带 task 接力指令，则在目标工作区注入用户侧「转交」消息并续跑。由 chat 运行时（useChat）处理。
    // 切换本身在界面上已有反馈（标签切过去 + 转交消息出现），这里不再弹全局 toast。
    window.dispatchEvent(
      new CustomEvent(WorkspaceSwitchApprovedEventName, {
        detail: { sessionId, targetPath, reason: suggestion.reason, task: suggestion.task },
      })
    )

    setStatus('done')
  })

  const reject = (): void => {
    setStatus('rejected')
  }

  return {
    approve,
    reject,
    status,
  }
}
