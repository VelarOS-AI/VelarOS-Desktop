import { z } from 'zod'

import { userFacingError } from '@shared/UserFacingError'

import { ObjectHashPattern, parseHistoryJson } from '../../utils/history'
import type { StoredMessageEnvelope, StoredWorkerThreadDetailFile } from '../types/HistoryTypes'

import { isStoredMessageEnvelope } from './HistoryPayloads'

/** 摘要与不可变正文身份只在同一 manifest 中登记一次。 */
export const WorkerThreadRefsSchema = z
  .array(
    z.object({
      threadId: z.string().refine((value) => value.trim().length > 0),
      summary: z.record(z.string(), z.unknown()),
      detailRef: z.string().regex(ObjectHashPattern),
      sourceSessionId: z.string().min(1).optional(),
    })
  )
  .refine((threads) => new Set(threads.map((thread) => thread.threadId)).size === threads.length)

const WorkerThreadDetailSchema = z.object({
  version: z.literal(2),
  sessionId: z.string(),
  threadId: z.string(),
  messages: z.array(z.custom<StoredMessageEnvelope>(isStoredMessageEnvelope)),
})

/** 正文的实际文件 hash、会话和线程必须全部命中根中的引用。 */
export function parseWorkerThreadDetail(
  raw: Uint8Array,
  sessionId: string,
  threadId: string,
  hash: string
): StoredWorkerThreadDetailFile {
  const detail = WorkerThreadDetailSchema.parse(parseHistoryJson(raw, hash))
  if (detail.sessionId !== sessionId || detail.threadId !== threadId)
    throw userFacingError('STORAGE_READ_FAILED', '子线程详情与会话索引不一致。', {
      key: 'errors.storage.historyUnavailable',
    })
  return detail
}
