// 子线程持久化只校验稳定外框，执行内容由产品解释。
import { z } from 'zod'

import { isEmpty, isNonBlankString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { StoredWorkerThread } from '../types/HistoryTypes'

const WorkerThreadSchema = z.looseObject({
  threadId: z.string().refine(isNonBlankString),
  messages: z.array(z.unknown()),
})
export const WorkerThreadsSchema = z
  .array(WorkerThreadSchema)
  .refine((threads) => new Set(threads.map((thread) => thread.threadId)).size === threads.length)

const WorkerThreadsFileSchema = z.object({
  version: z.literal(1),
  sessionId: z.string(),
  workerThreads: WorkerThreadsSchema,
})
const WorkerThreadDetailFileSchema = z.object({
  version: z.literal(1),
  sessionId: z.string(),
  threadId: z.string(),
  workerThread: WorkerThreadSchema,
})

/** 索引中的线程必须保持完整且唯一，不能丢掉坏条目后继续保存。 */
export function parseWorkerThreadSummaries(raw: string, sessionId: string): StoredWorkerThread[] {
  const parsed = WorkerThreadsFileSchema.parse(JSON.parse(raw))
  if (parsed.sessionId !== sessionId)
    throw new AppError('STORAGE_READ_FAILED', 'Worker thread summaries belong to another session')
  return parsed.workerThreads
}

/** 详情的文件身份和正文身份必须与索引指定的线程一致。 */
export function parseWorkerThreadDetail(
  raw: string,
  sessionId: string,
  threadId: string
): StoredWorkerThread {
  const parsed = WorkerThreadDetailFileSchema.parse(JSON.parse(raw))
  if (
    parsed.sessionId !== sessionId ||
    parsed.threadId !== threadId ||
    parsed.workerThread.threadId !== threadId
  )
    throw new AppError('STORAGE_READ_FAILED', 'Worker thread detail does not match its index')
  return parsed.workerThread
}

/** 首屏只保存卡片摘要；空 messages 表示详情需要按需加载。 */
export function createWorkerThreadSummaries(threads: StoredWorkerThread[]): StoredWorkerThread[] {
  return threads.map((thread) => ({ ...thread, messages: [] }))
}

/** 摘要保存不能清除未加载的执行详情；删除线程通过移除该身份表达。 */
export function preserveWorkerThreadMessages(
  incoming: StoredWorkerThread[],
  existing: StoredWorkerThread[]
): StoredWorkerThread[] {
  const byId = new Map(existing.map((thread) => [thread.threadId, thread]))
  return incoming.map((thread) => {
    if (!isEmpty(thread.messages)) return thread
    const previous = byId.get(thread.threadId)
    return previous ? { ...thread, messages: previous.messages } : thread
  })
}
