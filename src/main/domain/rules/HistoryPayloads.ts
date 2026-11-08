import { type ChatPersistedMessageEnvelope, isChatPersistedMessageEnvelope } from '@velaros/ipc'

import { isRecord, isString } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import { ObjectHashPattern, parseHistoryJson } from '../../utils/history'
import type { StoredMessageEnvelope, StoredMessagePayloadBlob } from '../types/HistoryTypes'

/** Main 只认自己的引用字段，不解析产品块或 opaque payload 内部格式。 */
export function isStoredMessageEnvelope(value: unknown): value is StoredMessageEnvelope {
  return (
    isChatPersistedMessageEnvelope(value) &&
    !Object.hasOwn(value, 'serialized') &&
    (!Object.hasOwn(value, 'payloadRef') ||
      (isRecord(value) && isString(value.payloadRef) && ObjectHashPattern.test(value.payloadRef)))
  )
}

/** 一个 hash 对应完整中立文件字节；产品 JSON 字符串不在 Main 解码。 */
export function parseMessagePayloadBlob(raw: Uint8Array, expectedHash: string): string {
  const blob = parseHistoryJson(raw, expectedHash)
  if (!isRecord(blob) || blob.version !== 2 || !isString(blob.payload))
    throw payloadReadError(expectedHash)
  return blob.payload
}

/** 产品字符串包装之后才计算身份，避免 UTF-8 对不同孤立代理项的替换发生别名。 */
export function createMessagePayloadBlob(payload: string): StoredMessagePayloadBlob {
  return { version: 2, payload }
}

/** 一个稳定消息身份只能拥有同一份载荷或一致缺席；不接受窗口和未加载正文之间的身份冲突。 */
export function messagePayloadReferences(
  messages: readonly StoredMessageEnvelope[]
): Map<string, string> {
  const seen = new Map<string, string | undefined>()
  const references = new Map<string, string>()
  for (const message of messages) {
    if (seen.has(message.id) && seen.get(message.id) !== message.payloadRef)
      throw userFacingError('VALIDATION', '同一消息身份包含相互冲突的载荷引用。', {
        key: 'errors.storage.snapshotInvalid',
      })
    seen.set(message.id, message.payloadRef)
    if (message.payloadRef) references.set(message.id, message.payloadRef)
  }
  return references
}

/** 被正式根引用的载荷不可读时保留盘面和真实 IO 原因。 */
export function payloadReadError(path: string, cause?: unknown): Error {
  return userFacingError(
    'STORAGE_READ_FAILED',
    '无法读取会话载荷文件。',
    { key: 'errors.storage.payloadUnavailable' },
    { cause, context: { path } }
  )
}

/** 私有磁盘引用不进入产品传输；其它扩展字段原样交还其 owner。 */
export function removeMessagePayloadRefs(
  messages: readonly StoredMessageEnvelope[]
): ChatPersistedMessageEnvelope[] {
  return messages.map(({ payloadRef: _reference, ...message }) => message)
}
