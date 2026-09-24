import { isAbsolute, resolve } from 'node:path'
import type {
  ChatFolderRegistryEntry,
  ChatFolderRegistrySnapshot,
} from '@velaros-ai/agent/protocol'
import {
  isArray,
  isEmpty,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  numberOrNull,
  toOptional,
  toNullable,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'

import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import {
  type ChatFolderExecutionBindingRecord,
  resolveMemberExecutionBinding,
} from '@shared/chat/folderExecutionBinding'

/** 当前文件夹注册表格式。 */
const FolderRegistrySchemaVersion = 1
/** 归一化文件夹注册表并保留有效的活跃文件夹。 */
export function normalizeFolderSnapshot(
  value: unknown,
  now: number,
  options: { strictExecutionBindings?: boolean } = {}
): Nullable<ChatFolderRegistrySnapshot> {
  const record = asRecord(value)
  if (!record || record.version !== FolderRegistrySchemaVersion) return null
  if (!isArray(record.folders)) return null

  const folders = record.folders
    .map((entry) => normalizeEntry(entry, now, options))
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

/** 校验单个文件夹的成员、归档状态和执行绑定。 */
export function normalizeEntry(
  value: unknown,
  now: number,
  options: { strictExecutionBindings?: boolean } = {}
): Nullable<ChatFolderRegistryEntry> {
  const record = asRecord(value)
  if (!record) return null
  if (
    Object.hasOwn(record, 'kind') ||
    Object.hasOwn(record, 'surfaceScope') ||
    Object.hasOwn(record, 'executionBinding')
  )
    return null

  const id = trimmedStringOrEmpty(record.id)
  if (!id) return null
  const memberSessionIds = isArray(record.memberSessionIds)
    ? record.memberSessionIds.filter((memberId): memberId is string => isNonBlankString(memberId))
    : []
  const memberSessionIdSet = new Set(memberSessionIds)
  const memberExecutionBindings = normalizeMemberExecutionBindings(record.memberExecutionBindings, {
    folderId: id,
    memberSessionIdSet,
    strict: !!options.strictExecutionBindings,
  })
  // 绑定本体非法 = 权威源坏了；宽容读到这里也必须停止，
  // 否则「读不懂的绑定」会被降级成「没有绑定」，等于把外部引擎会话悄悄路由回 Solo 运行时。
  if (!memberExecutionBindings) return null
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
  // 不再是 `memberExecutionBindings` 那样「每存一次盘悄悄抹一次」的静默数据丢失。
  return {
    id,
    title: isString(record.title) ? record.title : '',
    titleManuallyEdited: !!record.titleManuallyEdited,
    isPinned: !!record.isPinned,
    sidebarOrder: numberOrNull(record.sidebarOrder),
    archivedAt: numberOrNull(record.archivedAt),
    archivedMembers,
    memberExecutionBindings,
    createdAt: isNumber(record.createdAt) ? record.createdAt : now,
    updatedAt: isNumber(record.updatedAt) ? record.updatedAt : now,
    memberSessionIds,
    activeMemberSessionId: isString(record.activeMemberSessionId)
      ? record.activeMemberSessionId
      : (memberSessionIds[0] ?? ''),
  } satisfies ChatFolderRegistryEntry
}

/**
 * 成员级执行体绑定的归一化（**写入面唯一权威**，见 shared/chat/folderExecutionBinding）。
 *
 * 绑定本体逐条校验；非法时返回 null 让调用方走 fail-closed 分支。
 * 孤儿绑定（指不到本 folder 成员）与重复成员静默丢弃：与 `archivedMembers` 同款，
 * 它们影响不到路由——路由是先按成员归属找 folder，再在 folder 内查表。
 */
/** 按成员身份校验引擎绑定，严格读取时报告损坏数据。 */
export function normalizeMemberExecutionBindings(
  value: unknown,
  context: { folderId: string; memberSessionIdSet: Set<string>; strict: boolean }
): Nullable<NonNullable<ChatFolderRegistryEntry['memberExecutionBindings']>> {
  const bindings: NonNullable<ChatFolderRegistryEntry['memberExecutionBindings']> = []
  const boundMemberIds = new Set<string>()
  for (const item of isArray(value) ? value : []) {
    const entry = asRecord(item)
    const memberSessionId = trimmedStringOrEmpty(entry?.memberSessionId)
    if (
      !memberSessionId ||
      !context.memberSessionIdSet.has(memberSessionId) ||
      boundMemberIds.has(memberSessionId)
    )
      continue
    const binding = normalizeExecutionBinding(entry)
    if (!binding) {
      if (context.strict)
        throw userFacingError(
          'INVARIANT',
          'folders.json 含有非法成员绑定，已拒绝执行体路由。',
          { key: 'errors.chatFolder.registryUnavailable' },
          { context: { folderId: context.folderId, memberSessionId } }
        )
      return null
    }
    boundMemberIds.add(memberSessionId)
    bindings.push({ memberSessionId, ...binding })
  }
  return bindings
}

/** 读取当前支持的外部引擎与绝对工作区根目录。 */
export function normalizeExecutionBinding(
  value: unknown
): LooseOptional<ChatFolderExecutionBindingRecord> {
  const record = asRecord(value)
  if (!record || record.kind !== 'engine') return undefined
  if (record.engineId !== 'claude-code' && record.engineId !== 'codex') return undefined
  const workspaceRoot = trimmedStringOrEmpty(record.workspaceRoot)
  if (!workspaceRoot || !isAbsolute(workspaceRoot)) return undefined
  return {
    kind: 'engine',
    engineId: record.engineId,
    workspaceRoot: resolve(workspaceRoot),
  }
}

/** 逐成员的生效绑定；不可变性校验按它比对。 */
export function memberExecutionBindings(
  snapshot: ChatFolderRegistrySnapshot
): Map<string, LooseOptional<ChatFolderExecutionBindingRecord>> {
  const bindings = new Map<string, LooseOptional<ChatFolderExecutionBindingRecord>>()
  for (const folder of snapshot.folders)
    for (const memberSessionId of folder.memberSessionIds)
      bindings.set(
        memberSessionId,
        toOptional(resolveMemberExecutionBinding(folder, memberSessionId))
      )
  return bindings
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
