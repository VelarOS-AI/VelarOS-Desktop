import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import {
  isArray,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  Log,
  numberOrNull,
  toNullable,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros-ai/core/types'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros-ai/core/utils/FilePersistence'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

import { storagePathService } from '../core/PathService'

const FolderRegistrySchemaVersion = 1

/**
 * folder 注册表存储（storage/chat/folders.json）。
 *
 * folder（虚拟文件夹/会话组）的唯一落盘真值：title/pin/排序/成员列表/活跃成员都在这里，
 * 成员会话 manifest 不再反范式复制这些字段。文件损坏或缺失时返回 null，
 * renderer 会回退到「从成员 folderId 分组重建」的兜底路径。
 */
class ChatFolderRegistryStore {
  private readonly log = Log.tag('ChatFolderRegistryStore')

  public async save(snapshot: ChatFolderRegistrySnapshot): Promise<void> {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!normalized) {
      this.log.warn('ignored invalid folder registry snapshot')
      return
    }
    await writeJsonFileAtomically(storagePathService.getChatFoldersRegistryPath(), normalized, {
      trailingNewline: true,
    })
  }

  /** beforeunload 同步保存。 */
  public saveSync(snapshot: ChatFolderRegistrySnapshot): void {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!normalized) {
      this.log.warn('ignored invalid folder registry snapshot (sync)')
      return
    }
    writeJsonFileAtomicallySync(storagePathService.getChatFoldersRegistryPath(), normalized, {
      trailingNewline: true,
    })
  }

  public async load(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    const raw = await readFile(storagePathService.getChatFoldersRegistryPath(), 'utf-8').catch(
      () => null
    )
    return raw ? this.parseSnapshot(raw) : null
  }

  public loadSync(): Nullable<ChatFolderRegistrySnapshot> {
    const path = storagePathService.getChatFoldersRegistryPath()
    if (!existsSync(path)) return null
    try {
      return this.parseSnapshot(readFileSync(path, 'utf-8'))
    } catch (error) {
      this.log.warn('failed to read folder registry', { error })
      return null
    }
  }

  /** 启动恢复用：活跃 folder 的活跃成员会话 id。 */
  public async loadActiveMemberSessionId(): Promise<Nullable<string>> {
    const snapshot = await this.load()
    if (!snapshot) return null
    if (!snapshot.activeFolderId) return null

    const resolveVisibleMemberSessionId = (folder: ChatFolderRegistryEntry): Nullable<string> => {
      const archivedMemberIds = new Set(
        (folder.archivedMembers ?? []).map((entry) => entry.memberSessionId)
      )
      if (folder.activeMemberSessionId && !archivedMemberIds.has(folder.activeMemberSessionId))
        return folder.activeMemberSessionId
      return toNullable(
        folder.memberSessionIds.find((memberSessionId) => !archivedMemberIds.has(memberSessionId))
      )
    }
    const activeFolder = snapshot.folders.find(
      (folder) => folder.id === snapshot.activeFolderId && !isPresent(folder.archivedAt)
    )
    const activeMemberSessionId = activeFolder ? resolveVisibleMemberSessionId(activeFolder) : null
    if (activeMemberSessionId) return activeMemberSessionId
    for (const folder of snapshot.folders) {
      if (isPresent(folder.archivedAt)) continue
      const fallbackMemberSessionId = resolveVisibleMemberSessionId(folder)
      if (fallbackMemberSessionId) return fallbackMemberSessionId
    }
    return null
  }

  private parseSnapshot(raw: string): Nullable<ChatFolderRegistrySnapshot> {
    try {
      return this.normalizeSnapshot(JSON.parse(raw))
    } catch (error) {
      this.log.warn('failed to parse folder registry', { error })
      return null
    }
  }

  private normalizeSnapshot(value: unknown): Nullable<ChatFolderRegistrySnapshot> {
    const record = asRecord(value)
    if (!record || record.version !== FolderRegistrySchemaVersion) return null
    if (!isArray(record.folders)) return null

    const folders = record.folders
      .map((entry) => this.normalizeEntry(entry))
      .filter((entry): entry is ChatFolderRegistryEntry => !!entry)

    return {
      version: FolderRegistrySchemaVersion,
      activeFolderId: isString(record.activeFolderId) ? record.activeFolderId : '',
      folders,
      updatedAt: isNumber(record.updatedAt) ? record.updatedAt : Date.now(),
    }
  }

  private normalizeEntry(value: unknown): Nullable<ChatFolderRegistryEntry> {
    const record = asRecord(value)
    if (!record) return null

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

    return {
      id,
      kind: 'chat',
      title: isString(record.title) ? record.title : '',
      titleManuallyEdited: !!record.titleManuallyEdited,
      isPinned: !!record.isPinned,
      sidebarOrder: numberOrNull(record.sidebarOrder),
      archivedAt: numberOrNull(record.archivedAt),
      archivedMembers,
      surfaceScope: this.normalizeSurfaceScope(record.surfaceScope),
      createdAt: isNumber(record.createdAt) ? record.createdAt : Date.now(),
      updatedAt: isNumber(record.updatedAt) ? record.updatedAt : Date.now(),
      memberSessionIds,
      activeMemberSessionId: isString(record.activeMemberSessionId)
        ? record.activeMemberSessionId
        : (memberSessionIds[0] ?? ''),
    }
  }

  private normalizeSurfaceScope(value: unknown): ChatFolderRegistryEntry['surfaceScope'] {
    const record = asRecord(value)
    if (!record) return null
    const resourceId =
      trimmedStringOrEmpty(record.resourceId) || trimmedStringOrEmpty(record.projectRoot)
    return resourceId ? { surface: 'project', resourceId } : null
  }
}

export { ChatFolderRegistryStore }
