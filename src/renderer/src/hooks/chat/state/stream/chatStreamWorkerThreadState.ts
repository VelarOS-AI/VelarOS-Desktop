import type { StreamWorkerThreadPayload } from '@shared/types'
import type { ChatSession, ChatWorkerThread } from '@hooks/chat'

const WorkerThreadOutputMaxChars = 8000
const WorkerThreadOutputTruncatedSuffix = '\n...'

function limitWorkerThreadOutput(value: Nullable<string>): Nullable<string> {
  if (value == null || value.length <= WorkerThreadOutputMaxChars) {
    return value
  }

  return `${value.slice(0, WorkerThreadOutputMaxChars - WorkerThreadOutputTruncatedSuffix.length).trimEnd()}${WorkerThreadOutputTruncatedSuffix}`
}

function createWorkerThread(payload: StreamWorkerThreadPayload): ChatWorkerThread {
  return {
    threadId: payload.threadId,
    taskId: (isPresent(payload.taskId) ? payload.taskId : null),
    nodeId: (isPresent(payload.nodeId) ? payload.nodeId : null),
    title: payload.title,
    roleId: (isPresent(payload.roleId) ? payload.roleId : null),
    phase: (isPresent(payload.phase) ? payload.phase : null),
    status: (isPresent(payload.status) ? payload.status : null),
    workspaceTarget: (isPresent(payload.workspaceTarget) ? payload.workspaceTarget : null),
    dag: (isPresent(payload.dag) ? payload.dag : null),
    startedAt: payload.timestamp,
    updatedAt: payload.timestamp,
    output: limitWorkerThreadOutput((isPresent(payload.text) ? payload.text : null)),
    summary: (isPresent(payload.summary) ? payload.summary : null),
    error: (isPresent(payload.error) ? payload.error : null),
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
