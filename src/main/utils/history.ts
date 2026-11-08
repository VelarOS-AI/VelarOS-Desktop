import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { isObject } from '@velaros-ai/velaros/core'

import { StoragePaths } from '@shared/constants/storage'
import { userFacingError } from '@shared/UserFacingError'

import { sha256Hex } from './storage'

/** 只把真实 ENOENT 视为尚未创建，其余 IO 原因交给调用方。 */
export function isMissingHistoryPath(error: unknown): boolean {
  return isObject(error) && 'code' in error && error.code === 'ENOENT'
}

export const ObjectHashPattern = /^[a-f0-9]{64}$/u
export const ChatSessionStateFileName = 'manifest.json'
export const MessageChunkSize = 64

/** 成员目录的独立归档区。 */
export function getArchiveDirForMemberDirName(sessionsBaseDir: string, dirName: string): string {
  return join(sessionsBaseDir, dirName, StoragePaths.CHAT_SESSION_ARCHIVE_DIR)
}

/** 身份覆盖实际写入 JSON 字节，不忽略版本或正文。 */
export function hashJson(value: unknown): string {
  return sha256Hex(JSON.stringify(value))
}

export function getManifestPathInDir(sessionDir: string): string {
  return join(sessionDir, ChatSessionStateFileName)
}

export function getWorkerThreadDetailsDir(sessionDir: string): string {
  return join(sessionDir, 'worker-thread-details')
}

/** 线程身份只在根中寻址；正文路径只认内容 hash。 */
export function getWorkerThreadDetailPath(sessionDir: string, hash: string): string {
  return join(getWorkerThreadDetailsDir(sessionDir), `${hash}.json`)
}

export function getMessageChunkDir(sessionDir: string): string {
  return join(sessionDir, 'messages')
}

function getTimelineChunkDir(sessionDir: string, timelineKey: string): string {
  return join(getMessageChunkDir(sessionDir), hashJson(timelineKey))
}

export function getChunkPath(sessionDir: string, timelineKey: string, hash: string): string {
  return join(getTimelineChunkDir(sessionDir, timelineKey), `${hash}.json`)
}

export function getMessagePayloadDir(sessionDir: string): string {
  return join(sessionDir, 'payloads')
}

export function getMessagePayloadPath(sessionDir: string, hash: string): string {
  return join(getMessagePayloadDir(sessionDir), `${hash}.json`)
}

/** 内容身份直接核验文件字节，不允许 UTF-8 替换字符掩盖损坏。 */
export function hashHistoryBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 当前格式只接受完整 UTF-8 JSON；引用对象还必须命中真实字节 hash。 */
export function parseHistoryJson(bytes: Uint8Array, expectedHash?: string): unknown {
  if (expectedHash && hashHistoryBytes(bytes) !== expectedHash)
    throw userFacingError('STORAGE_READ_FAILED', '会话对象字节与内容身份不一致。', {
      key: 'errors.storage.payloadUnavailable',
    })
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
}
