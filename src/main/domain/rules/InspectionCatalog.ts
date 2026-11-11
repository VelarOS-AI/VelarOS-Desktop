import type { VelarHookListSessionsData, VelarHookSessionMemberSummary } from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { isArray, isNumber } from '@velaros-ai/velaros/core'
import { asRecord, readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import type { SessionCatalogEntry } from '../types/InspectionTypes'

/** 目录只包含已落盘、未单独归档的真实会话；注册表不生成替代成员。 */
export function buildVelarHookSessionCatalog(
  entries: SessionCatalogEntry[],
  registry: LooseOptional<ChatFolderRegistrySnapshot>
): VelarHookListSessionsData {
  const membersByFolder = new Map<string, VelarHookSessionMemberSummary[]>()
  const sessions: VelarHookSessionMemberSummary[] = []
  for (const { sessionId, session } of entries) {
    if (isNumber(session.archivedAt)) continue
    const paging = asRecord(session.messagePaging)
    const member: VelarHookSessionMemberSummary = {
      sessionId,
      title: readStringScalar(session.title),
      messageCount: isNumber(paging?.totalCount)
        ? Math.max(0, Math.floor(paging.totalCount))
        : isArray(session.messages)
          ? session.messages.length
          : 0,
      updatedAt: isNumber(session.updatedAt) ? session.updatedAt : 0,
    }
    const folderId = readStringScalar(session.folderId)
    if (!folderId) {
      sessions.push(member)
      continue
    }
    const members = membersByFolder.get(folderId) ?? []
    members.push(member)
    membersByFolder.set(folderId, members)
  }
  const registered = new Map((registry?.folders ?? []).map((folder) => [folder.id, folder]))
  const folderIds = new Set([...registered.keys(), ...membersByFolder.keys()])
  const folders = [...folderIds]
    .map((folderId) => {
      const folder = registered.get(folderId)
      const members = [...(membersByFolder.get(folderId) ?? [])].sort(
        (left, right) => right.updatedAt - left.updatedAt
      )
      return {
        folderId,
        title: readStringScalar(folder?.title),
        updatedAt: Math.max(folder?.updatedAt ?? 0, members[0]?.updatedAt ?? 0),
        archivedAt: folder?.archivedAt ?? null,
        members,
      }
    })
    .sort((left, right) => right.updatedAt - left.updatedAt)
  return { sessions, folderCount: folders.length, folders }
}
