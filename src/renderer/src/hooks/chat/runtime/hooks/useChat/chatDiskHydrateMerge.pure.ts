import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import { isEmpty, isNonBlankString, isPresent } from '@velaros-ai/core'

import type { ChatFolder, ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'

import {
  restoreFoldersFromRegistry,
  sortSessions,
} from '../../../state/session/chatSessionPersistence'

function hasLiveRuntime(session: Pick<ChatSession, 'isStreaming' | 'runtime'>): boolean {
  return isChatSessionBusy(session)
}

function hasInMemoryContentOrLiveRun(session: ChatSession): boolean {
  return (
    (isNonBlankString(session.id) && isNonBlankString(session.folderId)) ||
    !isEmpty(session.messages) ||
    hasLiveRuntime(session)
  )
}

/**
 * 水合冲突的裁决：**内存里活着的 run 永远赢**——磁盘那份是这次 run 开始前的旧照片，
 * 用它覆盖等于把正在流式的回答抹掉。
 * 反向的一条：内存空而磁盘有消息时让磁盘赢（启动期的空壳会话不许覆盖历史）。
 * 两条之外按 updatedAt 比新旧。
 */
function shouldKeepInMemorySession(
  inMemorySession: ChatSession,
  diskSession: ChatSession
): boolean {
  if (hasLiveRuntime(inMemorySession)) return true
  if (isEmpty(inMemorySession.messages) && !isEmpty(diskSession.messages)) return false

  return inMemorySession.updatedAt > diskSession.updatedAt
}

export function mergeDiskSessionsPreservingInMemory(
  prev: ChatState,
  diskSessions: ChatSession[]
): ChatSession[] {
  const previousById = new Map(prev.sessions.map((session) => [session.id, session]))
  const diskIds = new Set(diskSessions.map((session) => session.id))
  const mergedDiskSessions = diskSessions.map((diskSession) => {
    const inMemorySession = previousById.get(diskSession.id)
    return inMemorySession && shouldKeepInMemorySession(inMemorySession, diskSession)
      ? inMemorySession
      : diskSession
  })
  const onlyInMemory = prev.sessions.filter(
    (session) => !diskIds.has(session.id) && hasInMemoryContentOrLiveRun(session)
  )
  return sortSessions([...mergedDiskSessions, ...onlyInMemory])
}

/** 只把本次磁盘读取期间真正发生的字段修改覆盖到磁盘快照。 */
function mergeChangedFields<T extends object>(disk: T, baseline: T, current: T): T {
  const merged = { ...disk }
  for (const key of Object.keys(current) as Array<keyof T>) {
    if (!Object.is(current[key], baseline[key])) merged[key] = current[key]
  }
  return merged
}

function mergeMemberRecords<T extends { memberSessionId: string }>(
  disk: T[],
  baseline: T[],
  current: T[]
): T[] {
  const previous = new Map(baseline.map((entry) => [entry.memberSessionId, entry]))
  const latest = new Map(current.map((entry) => [entry.memberSessionId, entry]))
  const merged = new Map(disk.map((entry) => [entry.memberSessionId, entry]))
  for (const id of previous.keys()) if (!latest.has(id)) merged.delete(id)
  for (const [id, entry] of latest) {
    if (previous.get(id) !== entry) merged.set(id, entry)
  }
  return [...merged.values()]
}

function mergeHydratedFolder(
  disk: ChatFolder,
  baseline: ChatFolder,
  current: ChatFolder
): ChatFolder {
  const removedMembers = new Set(
    baseline.memberSessionIds.filter((id) => !current.memberSessionIds.includes(id))
  )
  return {
    ...mergeChangedFields(disk, baseline, current),
    // 首个成员先显示时，磁盘注册表里的其余成员尚未到达；修改归档或标题不能丢掉这些成员。
    memberSessionIds: [...new Set([...current.memberSessionIds, ...disk.memberSessionIds])].filter(
      (id) => !removedMembers.has(id)
    ),
    archivedMembers: mergeMemberRecords(
      disk.archivedMembers,
      baseline.archivedMembers,
      current.archivedMembers
    ),
    memberExecutionBindings: mergeMemberRecords(
      disk.memberExecutionBindings,
      baseline.memberExecutionBindings,
      current.memberExecutionBindings
    ),
  }
}

/** 一次启动恢复的所有权；两次读取之间的用户修改和删除持续有效。 */
export class ChatDiskHydrationMerge {
  private readonly deletedSessionIds = new Set<string>()
  private readonly deletedFolderIds = new Set<string>()
  private readonly sessionChanges = new Map<
    string,
    Array<{ previous: ChatSession; current: ChatSession }>
  >()
  private readonly folderChanges = new Map<
    string,
    Array<{ previous?: ChatFolder; current: ChatFolder }>
  >()
  private selectionOverride: string | undefined

  constructor(private baseline: ChatState) {}

  public merge({
    current,
    diskSessions,
    activeMemberId,
    registry,
  }: {
    current: ChatState
    diskSessions: ChatSession[]
    activeMemberId: string
    registry: Nullable<ChatFolderRegistrySnapshot>
  }): ChatState {
    const currentSessions = new Map(current.sessions.map((session) => [session.id, session]))
    const currentFolders = new Map(current.folders.map((folder) => [folder.id, folder]))
    const previousSessions = new Map(this.baseline.sessions.map((session) => [session.id, session]))
    const previousFolders = new Map(this.baseline.folders.map((folder) => [folder.id, folder]))
    for (const id of previousSessions.keys())
      if (!currentSessions.has(id)) this.deletedSessionIds.add(id)
    for (const id of previousFolders.keys())
      if (!currentFolders.has(id)) this.deletedFolderIds.add(id)
    for (const [id, latest] of currentSessions) {
      const previous = previousSessions.get(id)
      if (previous && previous !== latest) {
        const changes = this.sessionChanges.get(id) ?? []
        changes.push({ previous, current: latest })
        this.sessionChanges.set(id, changes)
      }
    }
    for (const [id, latest] of currentFolders) {
      const previous = previousFolders.get(id)
      if (previous !== latest) {
        const changes = this.folderChanges.get(id) ?? []
        changes.push({ previous, current: latest })
        this.folderChanges.set(id, changes)
      }
    }
    if (current.activeFolderId !== this.baseline.activeFolderId)
      this.selectionOverride = current.activeFolderId

    const mergedDisk = diskSessions.map((disk) => {
      let merged = disk
      for (const change of this.sessionChanges.get(disk.id) ?? []) {
        merged = hasLiveRuntime(change.current)
          ? change.current
          : mergeChangedFields(merged, change.previous, change.current)
      }
      return merged
    })
    const sessions = mergeDiskSessionsPreservingInMemory(current, mergedDisk).filter(
      (session) =>
        !this.deletedSessionIds.has(session.id) && !this.deletedFolderIds.has(session.folderId)
    )
    const diskFolders = restoreFoldersFromRegistry(registry, sessions)
    const registryFolderIds = new Set(registry?.folders.map((folder) => folder.id) ?? [])
    const mergedFolders = diskFolders
      .map((disk) => {
        let merged = !registryFolderIds.has(disk.id) ? (currentFolders.get(disk.id) ?? disk) : disk
        for (const change of this.folderChanges.get(disk.id) ?? []) {
          merged = change.previous
            ? mergeHydratedFolder(merged, change.previous, change.current)
            : change.current
        }
        return merged
      })
      .filter((folder) => !this.deletedFolderIds.has(folder.id))
    const folders = restoreFoldersFromRegistry(
      {
        version: 1,
        folders: mergedFolders,
        activeFolderId: '',
        updatedAt: registry?.updatedAt ?? 0,
      },
      sessions
    )
    // 用户刚建的空任务是当前视图草稿，继续保留到添加工作区或离开应用。
    for (const folder of current.folders) {
      if (
        isEmpty(folder.memberSessionIds) &&
        !this.deletedFolderIds.has(folder.id) &&
        !folders.some((entry) => entry.id === folder.id)
      )
        folders.push(folder)
    }
    const isVisible = (id: string): boolean =>
      folders.some((folder) => folder.id === id && !isPresent(folder.archivedAt))
    const activeFolderId =
      this.selectionOverride !== undefined
        ? isVisible(this.selectionOverride)
          ? this.selectionOverride
          : ''
        : registry && !registry.activeFolderId
          ? ''
          : ([
              registry?.activeFolderId,
              sessions.find((session) => session.id === activeMemberId)?.folderId,
              current.activeFolderId,
              folders.find((folder) => !isPresent(folder.archivedAt))?.id,
            ].find((id): id is string => !!id && isVisible(id)) ?? '')
    const next = { ...current, folders, sessions, activeFolderId }
    this.baseline = next
    return next
  }
}
