import { isArray, isNumber, Log, toNullable } from '@velaros-ai/core'
import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros-ai/core/types'
import { asRecord, readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'

import {
  type ChatSessionStateDiskEntry,
  type VelarHookListSessionsCommand,
  type VelarHookListSessionsData,
  type VelarHookSessionFolderSummary,
  type VelarHookSessionMemberSummary,
} from '@velaros/ipc'

const log = Log.tag('VelarHookSessionCatalog')

function parseSession(entry: ChatSessionStateDiskEntry): Nullable<Record<string, unknown>> {
  try {
    return asRecord(JSON.parse(entry.data))
  } catch (error) {
    log.warn('hook 会话目录忽略了无法解析的磁盘会话', { error, sessionId: entry.sessionId })
    return null
  }
}

function readMessageCount(session: Record<string, unknown>): number {
  const paging = asRecord(session.messagePaging)
  if (isNumber(paging?.totalCount)) return Math.max(0, Math.floor(paging.totalCount))
  return isArray(session.messages) ? session.messages.length : 0
}

function createMemberSummary(
  entry: ChatSessionStateDiskEntry,
  session: Record<string, unknown>
): VelarHookSessionMemberSummary {
  return {
    sessionId: entry.sessionId,
    space: readStringScalar(session.space),
    workspaceRoot:
      readStringScalar(session.rootPath) ?? readStringScalar(session.workspaceSourceRoot),
    title: readStringScalar(session.title),
    messageCount: readMessageCount(session),
    updatedAt: isNumber(session.updatedAt) ? session.updatedAt : 0,
  }
}

function createRegistryOnlyMember(
  sessionId: string,
  folder: ChatFolderRegistryEntry
): VelarHookSessionMemberSummary {
  return {
    sessionId,
    space: folder.surfaceScope ? 'project' : null,
    workspaceRoot: toNullable(folder.surfaceScope?.resourceId),
    title: null,
    messageCount: 0,
    updatedAt: folder.updatedAt,
  }
}

function createFolderSummary(
  folderId: string,
  members: VelarHookSessionMemberSummary[],
  registryFolder: LooseOptional<ChatFolderRegistryEntry>
): VelarHookSessionFolderSummary {
  const orderedMembers = [...members].sort((left, right) => right.updatedAt - left.updatedAt)
  // hook 寻址语义是「最近活跃成员」：注册表指针只有在不落后于最新成员时才可信——
  // registry 落盘可能滞后于成员会话落盘（hook 刚建的新成员跑完任务后，注册表指针
  // 仍指向旧成员），此时按成员 updatedAt 取最新，避免任务被投进陈旧会话。
  const freshestMember = toNullable(orderedMembers[0])
  const registryPointer = readStringScalar(registryFolder?.activeMemberSessionId)
  const registryIsFresh = (registryFolder?.updatedAt ?? 0) >= (freshestMember?.updatedAt ?? 0)
  const activeMemberSessionId =
    (registryIsFresh ? registryPointer : null) ?? freshestMember?.sessionId ?? registryPointer ?? ''
  const surfaceScope = toNullable(registryFolder?.surfaceScope)

  return {
    folderId,
    surface: surfaceScope ? 'workbench' : 'chat',
    projectRoot: toNullable(surfaceScope?.resourceId),
    title: toNullable(readStringScalar(registryFolder?.title)),
    activeMemberSessionId,
    updatedAt: Math.max(registryFolder?.updatedAt ?? 0, orderedMembers[0]?.updatedAt ?? 0),
    members: orderedMembers,
  }
}

function matchesQuery(
  folder: VelarHookSessionFolderSummary,
  query: Pick<VelarHookListSessionsCommand, 'surface' | 'projectRoot'>
): boolean {
  if (query.surface && folder.surface !== query.surface) return false
  const projectRoot = readStringScalar(query.projectRoot)
  return !projectRoot || folder.projectRoot === projectRoot
}

/** 从成员 manifest + folder 注册表构建 hook 可寻址目录，并保留旧版 Workbench 数据隔离。 */
export function buildVelarHookSessionCatalog(
  entries: ChatSessionStateDiskEntry[],
  registry: LooseOptional<ChatFolderRegistrySnapshot>,
  query: Pick<VelarHookListSessionsCommand, 'surface' | 'projectRoot'> = {}
): VelarHookListSessionsData {
  const registryFolders = new Map(
    (registry?.folders ?? []).map((folder) => [folder.id, folder] as const)
  )
  const membersByFolder = new Map<string, VelarHookSessionMemberSummary[]>()

  for (const entry of entries) {
    const session = parseSession(entry)
    if (!session) continue
    const folderId = readStringScalar(session.folderId) ?? entry.sessionId
    const members = membersByFolder.get(folderId) ?? []
    members.push(createMemberSummary(entry, session))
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
    .filter((folder) => matchesQuery(folder, query))
    .sort((left, right) => right.updatedAt - left.updatedAt)

  return { folderCount: folders.length, folders }
}
