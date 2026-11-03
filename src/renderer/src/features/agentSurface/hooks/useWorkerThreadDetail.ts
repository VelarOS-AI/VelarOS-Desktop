// 子任务详情按需读取，侧栏和工作区舞台共用同一恢复路径。
import { useEffect, useState } from 'react'

import { isArray, isEmpty, isNumber, isObject, Log, toNullable } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'
const log = Log.tag('worker-thread-detail')
type WorkerThreadDetailStatus = 'loading' | 'loaded' | 'failed'
function normalizeLoadedWorkerThread(value: unknown): Nullable<ChatWorkerThread> {
  if (!isObject(value)) return null

  const candidate = value as Partial<ChatWorkerThread>
  if (!candidate.threadId || !candidate.title) return null

  return {
    ...candidate,
    threadId: candidate.threadId,
    title: candidate.title,
    taskId: toNullable(candidate.taskId),
    nodeId: toNullable(candidate.nodeId),
    agentName: toNullable(candidate.agentName),
    roleId: toNullable(candidate.roleId),
    phase: toNullable(candidate.phase),
    status: toNullable(candidate.status),
    workspaceTarget: toNullable(candidate.workspaceTarget),
    dag: toNullable(candidate.dag),
    subagentType: toNullable(candidate.subagentType),
    mode: toNullable(candidate.mode),
    model: toNullable(candidate.model),
    startedAt: isNumber(candidate.startedAt) ? candidate.startedAt : 0,
    updatedAt: isNumber(candidate.updatedAt) ? candidate.updatedAt : 0,
    input: toNullable(candidate.input),
    output: toNullable(candidate.output),
    summary: toNullable(candidate.summary),
    error: toNullable(candidate.error),
    messages: isArray(candidate.messages) ? candidate.messages : [],
  }
}

function chooseWorkerThreadMessages(
  liveThread: ChatWorkerThread,
  loadedThread: ChatWorkerThread
): ChatWorkerThread['messages'] {
  return isEmpty(liveThread.messages) ? loadedThread.messages : liveThread.messages
}

function resolveWorkerThreadDetailThread(
  liveThread: ChatWorkerThread,
  loadedThread: Nullable<ChatWorkerThread>
): ChatWorkerThread {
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
  thread: ChatWorkerThread
): { thread: ChatWorkerThread; loading: boolean; failed: boolean } {
  const [threadDetailsById, setThreadDetailsById] = useState<Record<string, ChatWorkerThread>>({})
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
        const loadedThread = normalizeLoadedWorkerThread(response.workerThread)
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
