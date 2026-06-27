import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

import { isPromptFeaturesEnabledEventInWorkspaceContext } from './usePromptFeaturesEnabledBridge'

/** approve() 切换工作区成功后派发此事件，由 chat 运行时桥接为「自动续跑」一条 guidance 消息。 */
export const WorkspaceSwitchedContinueEventName = 'velaros:workspace-switched-continue'

interface WorkspaceSwitchedContinueDetail {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  targetPath: string
}

interface UseWorkspaceSwitchContinueBridgeOptions {
  onContinue: (detail: WorkspaceSwitchedContinueDetail) => void | Promise<void>
  sessionId: string
  workspaceContextId?: LooseOptional<string>
}

/**
 * 监听「工作区已批准切换」事件，在当前 session/工作区上下文匹配时触发续跑回调。
 * 复用 prompt-features 桥的同款 session/workspace 过滤，避免串台到其他会话。
 */
export function useWorkspaceSwitchContinueBridge({
  onContinue,
  sessionId,
  workspaceContextId,
}: UseWorkspaceSwitchContinueBridgeOptions): void {
  const sessionIdLatest = useLatest(sessionId)
  const workspaceContextIdLatest = useLatest(workspaceContextId)
  const onContinueLatest = useLatest(onContinue)

  const handleWorkspaceSwitched = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) return
    if (event.detail?.sessionId !== sessionIdLatest.current) return
    if (
      !isPromptFeaturesEnabledEventInWorkspaceContext(
        event.detail?.workspaceContextId,
        workspaceContextIdLatest.current
      )
    )
      return

    const targetPath = isString(event.detail?.targetPath) ? event.detail.targetPath : ''
    void Promise.resolve(
      onContinueLatest.current({
        sessionId: sessionIdLatest.current,
        workspaceContextId: workspaceContextIdLatest.current,
        targetPath,
      })
    )
  })

  useEventListener(WorkspaceSwitchedContinueEventName, handleWorkspaceSwitched)
}
