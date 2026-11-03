import { toNullable } from '@velaros-ai/velaros/core'

import type { ChatFolder } from '../../runtime/models/chatTypes'

type ArchivedFolderMember = ChatFolder['archivedMembers'][number]

export function findArchivedFolderMember(
  folder: Pick<ChatFolder, 'archivedMembers'>,
  memberSessionId: string
): Nullable<ArchivedFolderMember> {
  return toNullable(
    folder.archivedMembers.find((entry) => entry.memberSessionId === memberSessionId)
  )
}

export function isFolderMemberArchived(
  folder: Pick<ChatFolder, 'archivedMembers'>,
  memberSessionId: string
): boolean {
  return !!findArchivedFolderMember(folder, memberSessionId)
}

export function getVisibleFolderMemberSessionIds(
  folder: Pick<ChatFolder, 'memberSessionIds' | 'archivedMembers'>
): string[] {
  const archivedMemberIds = new Set(folder.archivedMembers.map((entry) => entry.memberSessionId))
  return folder.memberSessionIds.filter(
    (memberSessionId) => !archivedMemberIds.has(memberSessionId)
  )
}

export function normalizeArchivedFolderMembers(
  entries: readonly ArchivedFolderMember[],
  memberSessionIds: readonly string[]
): ArchivedFolderMember[] {
  const validMemberIds = new Set(memberSessionIds)
  const seen = new Set<string>()
  const normalized: ArchivedFolderMember[] = []

  for (const entry of entries) {
    const memberSessionId = entry.memberSessionId.trim()
    if (
      !memberSessionId ||
      !validMemberIds.has(memberSessionId) ||
      seen.has(memberSessionId) ||
      !Number.isFinite(entry.archivedAt)
    )
      continue
    seen.add(memberSessionId)
    normalized.push({ memberSessionId, archivedAt: entry.archivedAt })
  }

  return normalized
}
