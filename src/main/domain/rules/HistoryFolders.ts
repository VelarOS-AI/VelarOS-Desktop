import { ChatFolderRegistryVersion } from '@velaros/ipc'
import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import {
  isArray,
  isNonBlankString,
  isNumber,
  isString,
  numberOrNull,
  trimmedStringOrEmpty,
} from '@velaros-ai/velaros/core'
import { asRecord } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

/** 当前格式的文件夹只保存组织元数据，成员归档由各会话自身保存。 */
export function normalizeFolderSnapshot(
  value: unknown,
  now: number
): Nullable<ChatFolderRegistrySnapshot> {
  const record = asRecord(value)
  if (!record || record.version !== ChatFolderRegistryVersion || !isArray(record.folders))
    return null
  const folders = record.folders
    .map((entry) => normalizeEntry(entry, now))
    .filter((entry): entry is ChatFolderRegistryEntry => !!entry)
  return {
    version: ChatFolderRegistryVersion,
    activeSessionId: isNonBlankString(record.activeSessionId) ? record.activeSessionId : null,
    folders,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : now,
  }
}

/** 只读取当前组织合同，不保存资源身份或组内活跃成员指针。 */
export function normalizeEntry(value: unknown, now: number): Nullable<ChatFolderRegistryEntry> {
  const record = asRecord(value)
  if (!record) return null
  const id = trimmedStringOrEmpty(record.id)
  if (!id) return null
  return {
    id,
    title: isString(record.title) ? record.title : '',
    isPinned: !!record.isPinned,
    sidebarOrder: numberOrNull(record.sidebarOrder),
    archivedAt: numberOrNull(record.archivedAt),
    createdAt: isNumber(record.createdAt) ? record.createdAt : now,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : now,
    memberSessionIds: isArray(record.memberSessionIds)
      ? record.memberSessionIds.filter((id): id is string => isNonBlankString(id))
      : [],
  } satisfies ChatFolderRegistryEntry
}

/** 全局选择始终为真实会话身份，归档检查由会话读取边界执行。 */
export function resolveActiveSessionId(snapshot: ChatFolderRegistrySnapshot): Nullable<string> {
  return snapshot.activeSessionId
}
