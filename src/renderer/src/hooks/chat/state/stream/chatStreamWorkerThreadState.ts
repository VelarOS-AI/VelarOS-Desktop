import type { StreamWorkerThreadPayload } from '@shared/types'
import type { ChatSession, ChatWorkerThread } from '@hooks/chat'

const WorkerThreadOutputMaxChars = 8000
const WorkerThreadOutputTruncatedSuffix = '\n...'

function limitWorkerThreadOutput(value: string | null): string | null {
  if (value === null || value.length <= WorkerThreadOutputMaxChars) {
    return value
  }

  return `${value.slice(0, WorkerThreadOutputMaxChars - WorkerThreadOutputTruncatedSuffix.length).trimEnd()}${WorkerThreadOutputTruncatedSuffix}`
}

function createWorkerThread(payload: StreamWorkerThreadPayload): ChatWorkerThread {
  return {
    threadId: payload.threadId,
    taskId: payload.taskId ?? null,
    nodeId: payload.nodeId ?? null,
    title: payload.title,
    roleId: payload.roleId ?? null,
    phase: payload.phase ?? null,
    status: payload.status ?? null,
    workspaceTarget: payload.workspaceTarget ?? null,
    dag: payload.dag ?? null,
    startedAt: payload.timestamp,
    updatedAt: payload.timestamp,
    output: limitWorkerThreadOutput(payload.text ?? null),
    summary: payload.summary ?? null,
    error: payload.error ?? null,
  }
}

function mergeWorkerThread(
  existing: ChatWorkerThread,
  payload: StreamWorkerThreadPayload
): ChatWorkerThread {
  const nextOutput =
    payload.event === 'delta'
      ? limitWorkerThreadOutput(
          existing.output?.endsWith(WorkerThreadOutputTruncatedSuffix)
            ? existing.output
            : `${existing.output ?? ''}${payload.text ?? ''}`
        )
      : limitWorkerThreadOutput(payload.text ?? existing.output)

  return {
    ...existing,
    taskId: payload.taskId ?? existing.taskId,
    nodeId: payload.nodeId ?? existing.nodeId,
    title: payload.title || existing.title,
    roleId: payload.roleId ?? existing.roleId,
    phase: payload.phase ?? existing.phase,
    status: payload.status ?? existing.status,
    workspaceTarget: payload.workspaceTarget ?? existing.workspaceTarget,
    dag: payload.dag ?? existing.dag,
    updatedAt: payload.timestamp,
    output: nextOutput,
    summary: payload.summary ?? existing.summary,
    error: payload.error ?? existing.error,
  }
}

export function applyWorkerThreadEventToSession(
  session: ChatSession,
  payload: StreamWorkerThreadPayload
): ChatSession {
  const existingIndex = session.workerThreads.findIndex(
    (thread) => thread.threadId === payload.threadId
  )
  const workerThreads =
    existingIndex >= 0
      ? session.workerThreads.map((thread, index) =>
          index === existingIndex ? mergeWorkerThread(thread, payload) : thread
        )
      : [...session.workerThreads, createWorkerThread(payload)]

  return {
    ...session,
    workerThreads,
    updatedAt: Math.max(session.updatedAt, payload.timestamp),
  }
}
