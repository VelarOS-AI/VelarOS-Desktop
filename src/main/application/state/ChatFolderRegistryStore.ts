import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { Log } from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import { userFacingError } from '@shared/errors/UserFacingError'

import {
  normalizeFolderSnapshot,
  resolveActiveMemberSessionId,
} from '../../domain/rules/HistoryFolders'
import { createSnapshotWriteQueue } from '../../infrastructure/storage/SnapshotWriteQueue'
/** 单文件注册表共用一个写入键。 */
const FolderRegistryWriteKey = 'folders'
/** 产品持久化边界及读写回执。 */
export interface ChatFolderRegistryStoreApi {
  getRevision(): number
  save(snapshot: ChatFolderRegistrySnapshot): Promise<void>
  saveSync(snapshot: ChatFolderRegistrySnapshot): void
  load(): Promise<Nullable<ChatFolderRegistrySnapshot>>
  loadSync(): Nullable<ChatFolderRegistrySnapshot>
  loadActiveMemberSessionId(): Promise<Nullable<string>>
}

export class ChatFolderRegistryStore implements ChatFolderRegistryStoreApi {
  private readonly log = Log.tag('ChatFolderRegistryStore')
  private revision = 0

  /** 文件夹标题和归属变化的缓存代次。 */
  public getRevision(): number {
    return this.revision
  }

  /** 写串行队列：并发的 save 按调用顺序落盘，后一次整份覆盖前一次，不会交错写出半份文件。 */
  private readonly writes = createSnapshotWriteQueue()

  constructor(private readonly resolveRegistryPath: () => string) {}

  public async save(snapshot: ChatFolderRegistrySnapshot): Promise<void> {
    const requested = structuredClone(snapshot)
    try {
      await this.writes.run(FolderRegistryWriteKey, async (batch) => {
        const normalized = normalizeFolderSnapshot(requested, Date.now())
        if (!normalized)
          throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
            key: 'errors.chatFolder.snapshotInvalid',
          })
        this.assertUniqueMemberOwnership(normalized)
        await batch.stageJson(this.resolveRegistryPath(), normalized, {
          trailingNewline: true,
        })
      })
    } finally {
      this.revision += 1
    }
  }

  /**
   * beforeunload 同步保存。
   *
   * 校验通过后换代并同步落盘；先前异步快照的暂存文件不会再发布到正式路径。
   */
  public saveSync(snapshot: ChatFolderRegistrySnapshot): void {
    const normalized = normalizeFolderSnapshot(snapshot, Date.now())
    if (!normalized)
      throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
        key: 'errors.chatFolder.snapshotInvalid',
      })
    this.assertUniqueMemberOwnership(normalized)
    try {
      this.writes.runSync(FolderRegistryWriteKey, () => {
        writeJsonFileAtomicallySync(this.resolveRegistryPath(), normalized, {
          trailingNewline: true,
        })
      })
    } finally {
      this.revision += 1
    }
  }

  public async load(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    try {
      return this.parseSnapshot(await readFile(this.resolveRegistryPath(), 'utf-8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.log.warn('failed to read folder registry', { error })
      return null
    }
  }

  public loadSync(): Nullable<ChatFolderRegistrySnapshot> {
    const path = this.resolveRegistryPath()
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
    return snapshot ? resolveActiveMemberSessionId(snapshot) : null
  }

  private parseSnapshot(raw: string): Nullable<ChatFolderRegistrySnapshot> {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch (error) {
      this.log.warn('failed to parse folder registry', { error })
      return null
    }
    return normalizeFolderSnapshot(parsed, Date.now())
  }

  private assertUniqueMemberOwnership(snapshot: ChatFolderRegistrySnapshot): void {
    const ownerByMember = new Map<string, string>()
    for (const folder of snapshot.folders) {
      for (const memberSessionId of folder.memberSessionIds) {
        const owner = ownerByMember.get(memberSessionId)
        if (owner)
          throw userFacingError(
            'VALIDATION',
            `同一成员会话只能属于一个 folder。请备份并修复 ${this.resolveRegistryPath()}：从重复的 folder 中移除该成员 id 后重启 VelarOS。`,
            {
              key: 'errors.chatFolder.duplicateMembership',
              params: { path: this.resolveRegistryPath() },
            },
            { context: { memberSessionId, folderIds: [owner, folder.id] } }
          )
        ownerByMember.set(memberSessionId, folder.id)
      }
    }
  }
}
