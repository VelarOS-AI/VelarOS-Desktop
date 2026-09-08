/**
 * 会话转交种子的消费端：新会话成为当前会话且空闲时，认领本会话的转交种子（续跑简报），
 * autorun 则自动提交、否则仅回填到输入框。是 useChatHandoffSuggestion 批准分支的对端。
 *
 * 认领时机有两个，缺一不可：
 *  1. effect（挂载/会话切换/空闲态变化）——覆盖「先写种子、后进入会话」的常规顺序；
 *  2. 种子写入广播（SessionHandoffSeedWrittenEventName）——覆盖「会话已激活、effect 已跑过、
 *     种子才落地」的真实时序（approveHandoff 里 addWorkspaceToFolder 先激活后 resolve，
 *     种子写在 resolve 之后；没有广播则 deps 不变、effect 永不重查，种子搁浅到 TTL 过期）。
 *
 * 提交失败（会话尚未就绪等）自动回退为回填，避免简报丢失。
 */
import { useEffect, useRef } from 'react'
import { Log } from '@velaros-ai/core'

import {
  SessionHandoffSeedWrittenEventName,
  readSessionHandoffSeed,
  acknowledgeSessionHandoffSeed,
} from '@hooks/chat/runtime/hooks/useChat/sessionHandoffStore'
import { useEventListener, useMemoizedFn } from '@hooks/generic'

const log = Log.tag('use-session-handoff-autorun')

interface UseSessionHandoffAutorunOptions {
  sessionId: string
  /** 当前会话空闲、可安全自动提交时为 true。 */
  canAutorun: boolean
  hasMessages?: boolean
  submitPrompt: (prompt: string) => Promise<boolean>
  prefillPrompt: (prompt: string) => void
}

export function useSessionHandoffAutorun({
  sessionId,
  canAutorun,
  hasMessages = false,
  submitPrompt,
  prefillPrompt,
}: UseSessionHandoffAutorunOptions): void {
  // 每个会话只认领一次，避免重复提交。
  const consumedSessionIdsRef = useRef(new Set<string>())
  const submitPromptLatest = useMemoizedFn(submitPrompt)
  const prefillPromptLatest = useMemoizedFn(prefillPrompt)

  const claimSeed = useMemoizedFn((): void => {
    if (!sessionId || !canAutorun) return
    if (consumedSessionIdsRef.current.has(sessionId)) return

    const seed = readSessionHandoffSeed(sessionId)
    if (!seed) return
    // 准入成功到种子确认之间发生崩溃时，恢复后不能重复提交续跑任务。
    if (hasMessages) {
      acknowledgeSessionHandoffSeed(sessionId, seed.id)
      return
    }

    consumedSessionIdsRef.current.add(sessionId)

    if (!seed.autorun) {
      prefillPromptLatest(seed.prompt)
      acknowledgeSessionHandoffSeed(sessionId, seed.id)
      return
    }

    void submitPromptLatest(seed.prompt)
      .then((ok) => {
        if (!ok) prefillPromptLatest(seed.prompt)
        acknowledgeSessionHandoffSeed(sessionId, seed.id)
      })
      .catch((error) => {
        log.debug('转交续跑自动提交失败，回退为回填', {
          sessionId,
          error: String(error),
        })
        prefillPromptLatest(seed.prompt)
        acknowledgeSessionHandoffSeed(sessionId, seed.id)
      })
  })

  useEffect(() => {
    claimSeed()
  }, [canAutorun, claimSeed, hasMessages, sessionId])

  useEventListener(SessionHandoffSeedWrittenEventName, () => claimSeed())
}
