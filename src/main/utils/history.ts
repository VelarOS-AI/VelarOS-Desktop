import { join } from 'node:path'

import { ChatSessionStorageVersion } from '@velaros/ipc'

import { isBlank } from '@velaros-ai/core'

import { StoragePaths } from '@shared/constants/storage'

import { sha256Hex } from './storage'

/** 仅缺失路径可当作空存储，其余文件错误需要向调用者报告。 */
export function isMissingHistoryPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** 仅挑出未被当前快照引用的 JSON 文件；目录枚举和删除仍由存储所有者负责。 */
export function unreferencedJsonFiles(
  names: readonly string[],
  referenced: ReadonlySet<string>
): string[] {
  return names.filter((name) => name.endsWith('.json') && !referenced.has(name))
}
/**
 * 测试版 v1 会话 manifest，位于成员目录的 archive/ 私有存档区。
 * storage/chat/sessions/<memberId>/ 按 archive/、workspace/、browser/<site>/ 物理分区。
 */
export const ChatSessionStateFileName = 'manifest.json'

/** 子 Agent 执行线程独立文件名（位于成员 archive/ 存档区根）。 */
export const ChatWorkerThreadsFileName = 'worker-threads-v1.json'

/** 子 Agent 执行线程详情目录名（每个线程一个文件，按需加载）。 */
export const WorkerThreadDetailDirectoryName = 'worker-thread-details'

/** manifest schema 版本；与 renderer 保存的 ChatSessionStateSaveSnapshot.version 对齐。 */
export const SessionStateSchemaVersion = ChatSessionStorageVersion

/** 单 chunk 最多消息条数；影响随机读放大与 manifest.chunks 数量。 */
export const MessageChunkSize = 64

/** message chunk 文件目录名（相对隐藏系统工作区）。 */
export const MessageChunkDirectoryName = 'messages'

/** 单个 message chunk 文件 schema 版本。 */
export const MessageChunkSchemaVersion = 1

/**
 * 旁分区文件名后缀全集（按长后缀优先排列——`.prompts.jsonl` 必须先于 `.jsonl` 匹配，
 * 否则 prompt 审计文件会被剥成 `<id>.prompts` 这个不存在的会话，孤儿判定当场失准）。
 */
export const SidePartitionFileSuffixes = ['.prompts.jsonl', '.jsonl'] as const

/** 旁分区文件名 → 会话目录名段；后缀不认识就回 null（别人的文件不碰）。 */
export function toSidePartitionSessionSegment(fileName: string): Nullable<string> {
  const suffix = SidePartitionFileSuffixes.find((candidate) => fileName.endsWith(candidate))
  if (!suffix) return null
  const segment = fileName.slice(0, -suffix.length)
  return isBlank(segment) ? null : segment
}

/** 成员容器目录名 → 其 archive/ 存档区路径（枚举扫描用）。 */
export function getArchiveDirForMemberDirName(sessionsBaseDir: string, dirName: string): string {
  return join(sessionsBaseDir, dirName, StoragePaths.CHAT_SESSION_ARCHIVE_DIR)
}

/** 稳定 JSON stringify + SHA256，用于 chunk/manifest/timeline key 指纹。 */
export function hashJson(value: unknown): string {
  return sha256Hex(JSON.stringify(value))
}

/** chunk 文件名 stem：start index 左补零至 8 位。 */
export function createChunkId(start: number): string {
  return String(start).padStart(8, '0')
}

/** 成员存档区内的会话索引路径。 */
export function getManifestPathInDir(sessionDir: string): string {
  return join(sessionDir, ChatSessionStateFileName)
}

/** 成员存档区内的工作线程摘要路径。 */
export function getWorkerThreadsPathInDir(sessionDir: string): string {
  return join(sessionDir, ChatWorkerThreadsFileName)
}

/** 成员存档区内的工作线程详情目录。 */
export function getWorkerThreadDetailsDir(sessionDir: string): string {
  return join(sessionDir, WorkerThreadDetailDirectoryName)
}

/** 用线程身份指纹生成详情文件名。 */
export function workerThreadDetailFileName(threadId: string): string {
  return `${hashJson(threadId)}.json`
}

/** 按线程身份定位独立详情文件。 */
export function getWorkerThreadDetailPath(sessionDir: string, threadId: string): string {
  return join(getWorkerThreadDetailsDir(sessionDir), workerThreadDetailFileName(threadId))
}

/** 隐藏系统工作区下 messages/ chunk 根目录。 */
export function getMessageChunkDir(sessionDir: string): string {
  return join(sessionDir, MessageChunkDirectoryName)
}

/** 单个 timeline 的 chunk 子目录（timeline key 哈希名）。 */
export function getTimelineChunkDir(sessionDir: string, timelineKey: string): string {
  return join(getMessageChunkDir(sessionDir), hashJson(timelineKey))
}

/** 单个 chunk 文件路径：timelineDir + chunkId.json。 */
export function getChunkPath(sessionDir: string, timelineKey: string, chunkId: string): string {
  return join(getTimelineChunkDir(sessionDir, timelineKey), `${chunkId}.json`)
}
