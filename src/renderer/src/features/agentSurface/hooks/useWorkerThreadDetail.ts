// 子任务详情按需读取，侧栏和工作区舞台共用同一恢复路径。
import { useEffect, useState } from 'react'

import type { ConversationWorkerThread } from '@velaros-ai/ui/conversation'
import { isEmpty, isNull, Log, toNullable } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { restoreStoredWorkerThread } from '@/hooks/chat/state/session/chatSessionPersistence'
import { rendererIpc } from '@/ipc'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'
const log = Log.tag('worker-thread-detail')
type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'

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
    summary: liveThread.summary ?? loadedThread.summary,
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
  const [threadDetailsById, setThreadDetailsById] = useState<
    Record<string, ConversationWorkerThread>
  >({})
  const [threadDetailStatusById, setThreadDetailStatusById] = useState<
    Record<string, WorkerThreadDetailStatus>
  >({})
  const threadDetail = toNullable(threadDetailsById[thread.threadId])
  const threadForDetail = resolveWorkerThreadDetailThread(thread, threadDetail)
  const threadDetailStatus = toNullable(threadDetailStatusById[thread.threadId])
  const threadId = thread.threadId
  const hasLiveMessages = !isEmpty(thread.messages)

  useEffect(() => {
    if (hasLiveMessages) return

    let cancelled = false
    setThreadDetailStatusById((current) => ({
      ...current,
      [threadId]: 'loading',
    }))

    void (async (): Promise<void> => {
      try {
        const response = Result.unwrap(
          await rendererIpc.chat.loadWorkerThreadDetail({
            sessionId,
            threadId,
          })
        )
        const loadedThread = isNull(response.workerThread)
          ? null
          : projectConversationWorkerThreadForUi(restoreStoredWorkerThread(response.workerThread))
        if (!cancelled && loadedThread) {
          setThreadDetailsById((current) => ({
            ...current,
            [threadId]: loadedThread,
          }))
        }
        if (!cancelled) {
          setThreadDetailStatusById((current) => ({
            ...current,
            [threadId]: 'loaded',
          }))
        }
      } catch (error) {
        log.warn('load worker thread detail failed', { error, sessionId, threadId })
        if (!cancelled) {
          setThreadDetailStatusById((current) => ({
            ...current,
            [threadId]: 'failed',
          }))
        }
      }
    })()

    return () => {
      cancelled = true
    }
    // loading 是本 effect 的输出；它不能触发清理并丢弃自己仍在等待的详情。
  }, [sessionId, threadId, hasLiveMessages])

  return {
    thread: threadForDetail,
    loading: !hasLiveMessages && threadDetailStatus === 'loading',
    failed: !hasLiveMessages && threadDetailStatus === 'failed',
  }
}
