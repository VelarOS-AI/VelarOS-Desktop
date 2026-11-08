// 子任务详情按需读取，侧栏和工作区舞台共用同一恢复路径。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { ConversationWorkerThread } from '@velaros-ai/ui/conversation'
import { isEmpty, isNull, Log, toNullable } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { restoreDesktopConversationMessageGroups } from '@shared/conversation/DesktopChatPersistenceAdapter'
import { restoreStoredWorkerThread } from '@/hooks/chat/state/session/chatSessionPersistence'
import { rendererIpc } from '@/ipc'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'
const log = Log.tag('worker-thread-detail')
type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

interface WorkerDetailScope {
  sessionId: string
}

interface WorkerDetailOutcome {
  status: WorkerThreadDetailStatus
  thread: Nullable<ConversationWorkerThread>
}

interface WorkerDetailCache {
  scope: WorkerDetailScope
  outcomes: Map<string, WorkerDetailOutcome>
}

function chooseWorkerThreadMessages(
  liveThread: ConversationWorkerThread,
  loadedThread: ConversationWorkerThread
): ConversationWorkerThread['messages'] {
  return isEmpty(liveThread.messages) ? loadedThread.messages : liveThread.messages
}

function resolveWorkerThreadDetailThread(
  liveThread: ConversationWorkerThread,
  loadedThread: Nullable<ConversationWorkerThread>
): ConversationWorkerThread {
  if (!loadedThread) return liveThread

  return {
    ...loadedThread,
    ...liveThread,
    input: liveThread.input ?? loadedThread.input,
    output: liveThread.output ?? loadedThread.output,
    error: liveThread.error ?? loadedThread.error,
    messages: chooseWorkerThreadMessages(liveThread, loadedThread),
    startedAt: liveThread.startedAt || loadedThread.startedAt,
    updatedAt: Math.max(liveThread.updatedAt, loadedThread.updatedAt),
  }
}

export function useWorkerThreadDetail(
  sessionId: string,
  thread: ConversationWorkerThread
): { thread: ConversationWorkerThread; loading: boolean; failed: boolean } {
  const scope = useMemo<WorkerDetailScope>(() => ({ sessionId }), [sessionId])
  const currentScope = useRef<Nullable<WorkerDetailScope>>(null)
  const [cache, setCache] = useState<WorkerDetailCache>({ scope, outcomes: new Map() })
  const outcome = cache.scope === scope ? cache.outcomes.get(thread.threadId) : undefined
  const threadDetail = toNullable(outcome?.thread)
  const threadForDetail = resolveWorkerThreadDetailThread(thread, threadDetail)
  const threadId = thread.threadId
  const hasLiveMessages = !isEmpty(thread.messages)

  useLayoutEffect(() => {
    currentScope.current = scope
    return () => {
      if (currentScope.current === scope) currentScope.current = null
    }
  }, [scope])

  useEffect(() => {
    if (hasLiveMessages) return

    let cancelled = false
    const publish = (
      status: WorkerThreadDetailStatus,
      loadedThread: Nullable<ConversationWorkerThread> = null
    ): void => {
      if (cancelled || currentScope.current !== scope) return
      setCache((current) => {
        if (cancelled || currentScope.current !== scope) return current
        const outcomes = new Map<string, WorkerDetailOutcome>(
          current.scope === scope ? current.outcomes : []
        )
        outcomes.set(threadId, {
          status,
          thread: status === 'loaded' ? loadedThread : (outcomes.get(threadId)?.thread ?? null),
        })
        return { scope, outcomes }
      })
    }
    publish('loading')

    void (async (): Promise<void> => {
      try {
        const response = Result.unwrap(
          await rendererIpc.chat.loadWorkerThreadDetail({
            sessionId: scope.sessionId,
            threadId,
          })
        )
        let loadedThread: Nullable<ConversationWorkerThread> = null
        if (isNull(response.workerThread)) {
          restoreDesktopConversationMessageGroups([], response.payloads)
        } else {
          loadedThread = projectConversationWorkerThreadForUi(
            restoreStoredWorkerThread(response.workerThread, response.payloads)
          )
        }
        publish('loaded', loadedThread)
      } catch (error) {
        log.warn('load worker thread detail failed', {
          error,
          sessionId: scope.sessionId,
          threadId,
        })
        publish('failed')
      }
    })()

    return () => {
      cancelled = true
    }
    // loading 是本 effect 的输出；它不能触发清理并丢弃自己仍在等待的详情。
  }, [scope, threadId, hasLiveMessages])

  return {
    thread: threadForDetail,
    loading: !hasLiveMessages && (!outcome || outcome.status === 'loading'),
    failed: !hasLiveMessages && outcome?.status === 'failed',
  }
}
