import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import {
  isArray,
  isEmpty,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  numberOrNull,
  toNullable,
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

/**
 * 校验单个文件夹的成员与归档状态。
 *
 * 外部引擎下线前的执行绑定（文件夹级 `executionBinding`、成员级 `memberExecutionBindings`）读的时候
 * 忽略：这些文件夹照常读成普通文件夹，下次保存时字段自然消失。
 */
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

  // `satisfies` 把返回键集钉死在类型定义上：归一化器是反腐层，**它必须对字段集穷举负责**。
  // 上游 ChatFolderRegistryEntry 新增字段（哪怕是可选字段）而这里忘了跟进，是编译期红灯，
  // 不会变成「每存一次盘悄悄抹一次」的静默数据丢失。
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
      : (memberSessionIds[0] ?? ''),
  } satisfies ChatFolderRegistryEntry
}

/** 选择活跃文件夹中的可见成员，否则按注册顺序查找可见成员。 */
export function resolveActiveMemberSessionId(
  snapshot: ChatFolderRegistrySnapshot
): Nullable<string> {
  if (!snapshot.activeFolderId) return null
  const activeFolder = snapshot.folders.find(
    (folder) => folder.id === snapshot.activeFolderId && !isPresent(folder.archivedAt)
  )
  const activeMemberSessionId = activeFolder ? resolveVisibleMemberSessionId(activeFolder) : null
  if (activeMemberSessionId) return activeMemberSessionId
  for (const folder of snapshot.folders) {
    if (isPresent(folder.archivedAt)) continue
    const memberSessionId = resolveVisibleMemberSessionId(folder)
    if (memberSessionId) return memberSessionId
  }
  return null
}

/** 优先返回当前活跃成员，其次返回首个未归档成员。 */
function resolveVisibleMemberSessionId(folder: ChatFolderRegistryEntry): Nullable<string> {
  const archivedMemberIds = new Set(
    (folder.archivedMembers ?? []).map((entry) => entry.memberSessionId)
  )
  if (folder.activeMemberSessionId && !archivedMemberIds.has(folder.activeMemberSessionId))
    return folder.activeMemberSessionId
  return toNullable(
    folder.memberSessionIds.find((memberSessionId) => !archivedMemberIds.has(memberSessionId))
  )
}
