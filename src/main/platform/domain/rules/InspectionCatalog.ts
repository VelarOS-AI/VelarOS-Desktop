import {
  isWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import type { HookSessionIndexEntry } from '../types/InspectionTypes'

import type {
  ChatFolderRegistryEntry,
  ChatFolderRegistrySnapshot,
} from '@velaros-ai/agent/protocol'
import { isArray, isNumber, toNullable } from '@velaros-ai/core'
import { asRecord, readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import {
  type VelarHookListSessionsData,
  type VelarHookSessionFolderSummary,
  type VelarHookSessionMemberSummary,
} from '@velaros/ipc'

import type { SessionCatalogEntry } from '../types/InspectionTypes'

/** 使用分页总数投影消息数量。 */
function readMessageCount(session: Record<string, unknown>): number {
  const paging = asRecord(session.messagePaging)
  if (isNumber(paging?.totalCount)) return Math.max(0, Math.floor(paging.totalCount))
  return isArray(session.messages) ? session.messages.length : 0
}

/** 投影落盘成员及其执行绑定。 */
function createMemberSummary(
  entry: SessionCatalogEntry,
  session: Record<string, unknown>,
  folder: LooseOptional<ChatFolderRegistryEntry>
): VelarHookSessionMemberSummary {
  const executionBinding = folder?.memberExecutionBindings?.find(
    (binding) => binding.memberSessionId === entry.sessionId
  )
  return {
    sessionId: entry.sessionId,
    space: readStringScalar(session.space),
    workspaceRoot:
      readStringScalar(session.rootPath) ?? readStringScalar(session.workspaceSourceRoot),
    title: readStringScalar(session.title),
    messageCount: readMessageCount(session),
    updatedAt: isNumber(session.updatedAt) ? session.updatedAt : 0,
    executionBinding: executionBinding
      ? {
          kind: executionBinding.kind,
          engineId: executionBinding.engineId,
          workspaceRoot: executionBinding.workspaceRoot,
        }
      : null,
  }
}

/** 投影已注册、等待首次保存的成员。 */
function createRegistryOnlyMember(
  sessionId: string,
  folder: ChatFolderRegistryEntry
): VelarHookSessionMemberSummary {
  // 注册表里有、磁盘上还没有 manifest 的成员：空间与工作区根只能等它自己落盘后才知道。
  return {
    sessionId,
    space: null,
    workspaceRoot: null,
    title: null,
    messageCount: 0,
    updatedAt: folder.updatedAt,
    executionBinding: toNullable(
      folder.memberExecutionBindings?.find((binding) => binding.memberSessionId === sessionId)
    ),
  }
}

/** 按成员活跃时间和注册表新鲜度选择当前成员。 */
function createFolderSummary(
  folderId: string,
  members: VelarHookSessionMemberSummary[],
  registryFolder: LooseOptional<ChatFolderRegistryEntry>
): VelarHookSessionFolderSummary {
  // Desktop 只有一个会话面（主窗口聊天面）——folder 不再带任何表面/项目分区轴。
  const orderedMembers = [...members].sort((left, right) => right.updatedAt - left.updatedAt)
  // hook 寻址语义是「最近活跃成员」：注册表指针只有在不落后于最新成员时才可信——
  // registry 落盘可能滞后于成员会话落盘（hook 刚建的新成员跑完任务后，注册表指针
  // 仍指向旧成员），此时按成员 updatedAt 取最新，避免任务被投进陈旧会话。
  const freshestMember = toNullable(orderedMembers[0])
  const registryPointer = readStringScalar(registryFolder?.activeMemberSessionId)
  const registryIsFresh = (registryFolder?.updatedAt ?? 0) >= (freshestMember?.updatedAt ?? 0)
  const activeMemberSessionId =
    (registryIsFresh ? registryPointer : null) ?? freshestMember?.sessionId ?? registryPointer ?? ''

  return {
    folderId,
    title: toNullable(readStringScalar(registryFolder?.title)),
    activeMemberSessionId,
    updatedAt: Math.max(registryFolder?.updatedAt ?? 0, orderedMembers[0]?.updatedAt ?? 0),
    archivedAt: toNullable(registryFolder?.archivedAt),
    members: orderedMembers,
  }
}

/** 从成员 manifest + folder 注册表构建 hook 可寻址目录。 */
export function buildVelarHookSessionCatalog(
  entries: SessionCatalogEntry[],
  registry: LooseOptional<ChatFolderRegistrySnapshot>
): VelarHookListSessionsData {
  const registryFolders = new Map(
    (registry?.folders ?? []).map((folder) => [folder.id, folder] as const)
  )
  const membersByFolder = new Map<string, VelarHookSessionMemberSummary[]>()

  for (const entry of entries) {
    const { session } = entry
    const folderId = readStringScalar(session.folderId) ?? entry.sessionId
    const members = membersByFolder.get(folderId) ?? []
    members.push(createMemberSummary(entry, session, registryFolders.get(folderId)))
    membersByFolder.set(folderId, members)
  }

  for (const folder of registryFolders.values()) {
    const members = membersByFolder.get(folder.id) ?? []
    const knownMemberIds = new Set(members.map((member) => member.sessionId))
    for (const sessionId of folder.memberSessionIds) {
      if (knownMemberIds.has(sessionId)) continue
      members.push(createRegistryOnlyMember(sessionId, folder))
      knownMemberIds.add(sessionId)
    }
    membersByFolder.set(folder.id, members)
  }

  const folderIds = new Set([...membersByFolder.keys(), ...registryFolders.keys()])
  const folders = [...folderIds]
    .map((folderId) =>
      createFolderSummary(
        folderId,
        membersByFolder.get(folderId) ?? [],
        registryFolders.get(folderId)
      )
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)

  return { folderCount: folders.length, folders }
}

/** 非法空间数据在只读索引中视为缺席。 */
export function toIndexedSpace(value: unknown): Nullable<WorkspaceSpaceKind> {
  return isWorkspaceSpaceKind(value) ? value : null
}

/** 成员精确匹配优先，文件夹按最近更新的成员寻址。 */
export function resolveFromIndex(
  index: Map<string, HookSessionIndexEntry>,
  sessionId: string
): Nullable<{ sessionId: string; found: boolean }> {
  if (index.has(sessionId)) return { sessionId, found: true }

  let best: Nullable<{ id: string; updatedAt: number }> = null
  for (const [memberSessionId, entry] of index) {
    if (entry.folderId !== sessionId) continue
    if (!best || entry.updatedAt > best.updatedAt)
      best = { id: memberSessionId, updatedAt: entry.updatedAt }
  }
  return best ? { sessionId: best.id, found: true } : null
}
