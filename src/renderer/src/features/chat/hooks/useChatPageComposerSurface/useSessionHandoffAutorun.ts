/**
 * 会话转交种子的消费端：新会话成为当前会话且空闲时，认领本会话的转交种子（续跑简报），
 * autorun 则自动提交、否则仅回填到输入框。是 useChatHandoffSuggestion 批准分支的对端。
 *
 * 提交失败（会话尚未就绪等）自动回退为回填，避免简报丢失。
 */
import { useEffect, useRef } from 'react'

import { takeSessionHandoffSeed } from '@hooks/chat/runtime/hooks/useChat/sessionHandoffStore'
import { useMemoizedFn } from '@hooks/generic'

const log = Log.tag('use-session-handoff-autorun')

interface UseSessionHandoffAutorunOptions {
  sessionId: string
  /** 当前会话空闲、可安全自动提交时为 true。 */
  canAutorun: boolean
  submitPrompt: (prompt: string) => Promise<boolean>
  prefillPrompt: (prompt: string) => void
}

export function useSessionHandoffAutorun({
  sessionId,
  canAutorun,
  submitPrompt,
  prefillPrompt,
}: UseSessionHandoffAutorunOptions): void {
  // 每个会话只认领一次，避免重复提交。
  const consumedSessionIdsRef = useRef(new Set<string>())
  const submitPromptLatest = useMemoizedFn(submitPrompt)
  const prefillPromptLatest = useMemoizedFn(prefillPrompt)

  useEffect(() => {
    if (!sessionId || !canAutorun) return
    if (consumedSessionIdsRef.current.has(sessionId)) return

    const seed = takeSessionHandoffSeed(sessionId)
    if (!seed) return

    consumedSessionIdsRef.current.add(sessionId)

    if (!seed.autorun) {
      prefillPromptLatest(seed.prompt)
      return
    }

    void submitPromptLatest(seed.prompt)
      .then((ok) => {
        if (!ok) prefillPromptLatest(seed.prompt)
      })
      .catch((error) => {
        log.debug('转交续跑自动提交失败，回退为回填', {
          sessionId,
          error: String(error),
        })
        prefillPromptLatest(seed.prompt)
      })
  }, [canAutorun, prefillPromptLatest, sessionId, submitPromptLatest])
}
