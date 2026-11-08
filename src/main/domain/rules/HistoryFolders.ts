import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import {
  isArray,
  isEmpty,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  numberOrNull,
  trimmedStringOrEmpty,
} from '@velaros-ai/velaros/core'
import { asRecord } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

/** 当前文件夹注册表格式。 */
const FolderRegistrySchemaVersion = 1
/** 归一化文件夹注册表并保留有效的活跃文件夹。 */
export function normalizeFolderSnapshot(
  value: unknown,
  now: number
): Nullable<ChatFolderRegistrySnapshot> {
  const record = asRecord(value)
  if (!record || record.version !== FolderRegistrySchemaVersion) return null
  if (!isArray(record.folders)) return null

  const folders = record.folders
    .map((entry) => normalizeEntry(entry, now))
    .filter((entry): entry is ChatFolderRegistryEntry => !!entry)
    .filter((entry) => !isEmpty(entry.memberSessionIds))

  const activeFolderId = isString(record.activeFolderId) ? record.activeFolderId : ''

  return {
    version: FolderRegistrySchemaVersion,
    activeFolderId: folders.some((folder) => folder.id === activeFolderId) ? activeFolderId : '',
    folders,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : now,
  }
}

/** 校验单个文件夹的成员与归档状态。 */
export function normalizeEntry(value: unknown, now: number): Nullable<ChatFolderRegistryEntry> {
  const record = asRecord(value)
  if (!record) return null
  if (Object.hasOwn(record, 'kind') || Object.hasOwn(record, 'surfaceScope')) return null

  const id = trimmedStringOrEmpty(record.id)
  if (!id) return null
  const memberSessionIds = isArray(record.memberSessionIds)
    ? record.memberSessionIds.filter((memberId): memberId is string => isNonBlankString(memberId))
    : []
  const memberSessionIdSet = new Set(memberSessionIds)
  const archivedMemberIds = new Set<string>()
  const archivedMembers = isArray(record.archivedMembers)
    ? record.archivedMembers.flatMap((value) => {
        const entry = asRecord(value)
        const memberSessionId = trimmedStringOrEmpty(entry?.memberSessionId)
        if (
          !memberSessionId ||
          !memberSessionIdSet.has(memberSessionId) ||
          archivedMemberIds.has(memberSessionId) ||
          !isNumber(entry?.archivedAt)
        )
          return []
        archivedMemberIds.add(memberSessionId)
        return [{ memberSessionId, archivedAt: entry.archivedAt }]
      })
    : []

  // 字段跟随当前合同；完整键集由 normalize-keys 门检查。
  return {
    id,
    title: isString(record.title) ? record.title : '',
    titleManuallyEdited: !!record.titleManuallyEdited,
    isPinned: !!record.isPinned,
    sidebarOrder: numberOrNull(record.sidebarOrder),
    archivedAt: numberOrNull(record.archivedAt),
    archivedMembers,
    createdAt: isNumber(record.createdAt) ? record.createdAt : now,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : now,
    memberSessionIds,
    activeMemberSessionId: isString(record.activeMemberSessionId)
      ? record.activeMemberSessionId
      : '',
  } satisfies ChatFolderRegistryEntry
}

/** 成员选择只读取注册表明确记录的身份，不从更新时间或排列顺序猜测。 */
export function readSelectedMemberSessionId(
  folder: Pick<ChatFolderRegistryEntry, 'activeMemberSessionId' | 'memberSessionIds'>
): Nullable<string> {
  const selected = folder.activeMemberSessionId
  return selected && folder.memberSessionIds.includes(selected) ? selected : null
}

/** 启动只预读当前选中的可见成员；没有有效选择时保留欢迎页。 */
export function resolveActiveMemberSessionId(
  snapshot: ChatFolderRegistrySnapshot
): Nullable<string> {
  const folder = snapshot.folders.find(
    (entry) => entry.id === snapshot.activeFolderId && !isPresent(entry.archivedAt)
  )
  if (!folder) return null
  const selected = readSelectedMemberSessionId(folder)
  return selected && !folder.archivedMembers?.some((entry) => entry.memberSessionId === selected)
    ? selected
    : null
}
