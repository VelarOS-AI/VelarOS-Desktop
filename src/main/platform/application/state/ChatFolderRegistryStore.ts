import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { parse } from 'node:path'
import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import {
  type ChatFolderExecutionBindingRecord,
  listFolderEngineMemberSessionIds,
  resolveMemberExecutionBinding,
} from '@shared/chat/folderExecutionBinding'
import { userFacingError } from '@shared/errors/UserFacingError'

import { createSnapshotWriteQueue } from '../../infrastructure/storage/SnapshotWriteQueue'
import {
  normalizeFolderSnapshot,
  memberExecutionBindings,
  resolveActiveMemberSessionId,
} from '../../domain/rules/HistoryFolders'
/** 单文件注册表共用一个写入键。 */
const FolderRegistryWriteKey = 'folders'
/** 产品持久化边界及读写回执。 */
export interface ChatFolderRegistryStoreApi {
  getRevision(): number
  save(snapshot: ChatFolderRegistrySnapshot): Promise<void>
  saveSync(snapshot: ChatFolderRegistrySnapshot): void
  load(): Promise<Nullable<ChatFolderRegistrySnapshot>>
  resolveExecutionBinding(
    memberSessionId: string
  ): Promise<Nullable<ChatFolderExecutionBindingRecord>>
  listEngineMemberSessionIds(engineId?: string): Promise<string[]>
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

  /**
   * 写串行队列：`save()` 是标准的读-改-写，中间那个 `await`（不可变性校验的权威读）就是竞态窗口。
   * 并发两次 save 时后写方读到的是前写方落盘**之前**的快照——绑定不可变校验在它眼里无事发生
   * （安全不变量被绕过），落盘又把前写方的文件夹结构整体覆盖（lost update）。
   */
  private readonly writes = createSnapshotWriteQueue()

  constructor(private readonly resolveRegistryPath: () => string) {}

  public async save(snapshot: ChatFolderRegistrySnapshot): Promise<void> {
    const requested = structuredClone(snapshot)
    try {
      await this.writes.run(FolderRegistryWriteKey, async (batch) => {
        const normalized = normalizeFolderSnapshot(requested, Date.now(), {
          strictExecutionBindings: true,
        })
        if (!normalized)
          throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
            key: 'errors.chatFolder.snapshotInvalid',
          })
        this.assertUniqueMemberOwnership(normalized)
        this.assertExecutionBindingsImmutable(await this.loadAuthoritativeSnapshot(), normalized)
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
    const normalized = normalizeFolderSnapshot(snapshot, Date.now(), {
      strictExecutionBindings: true,
    })
    if (!normalized)
      throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
        key: 'errors.chatFolder.snapshotInvalid',
      })
    this.assertUniqueMemberOwnership(normalized)
    this.assertExecutionBindingsImmutable(this.loadAuthoritativeSnapshotSync(), normalized)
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

  /**
   * 主进程权威路由：只按 folders.json 的成员关系解析，renderer payload/space 均不参与。
   *
   * 绑定属于**工作区**不属于文件夹（2026-08-07）：解析规则住在 `shared/chat`，与 renderer 共用
   * 一份实现——两处各写一遍的后果是「界面显示归 Claude，主进程路由给 Velar」。
   */
  public async resolveExecutionBinding(
    memberSessionId: string
  ): Promise<Nullable<ChatFolderExecutionBindingRecord>> {
    const snapshot = await this.loadAuthoritativeSnapshot()
    const matches = snapshot?.folders.filter((entry) =>
      entry.memberSessionIds.includes(memberSessionId)
    )
    if (!matches?.length) return null
    if (matches.length > 1)
      throw userFacingError(
        'INVARIANT',
        'folders.json 中成员归属重复，已拒绝执行体路由。',
        {
          key: 'errors.chatFolder.duplicateMembership',
          params: { path: this.resolveRegistryPath() },
        },
        { context: { memberSessionId, folderIds: matches.map((folder) => folder.id) } }
      )
    const folder = matches[0]
    return folder ? resolveMemberExecutionBinding(folder, memberSessionId) : null
  }

  /** 启用门关闭时的权威清单：所有 engine folder 成员都必须收敛 WAL，即使尚未创建 driver。 */
  public async listEngineMemberSessionIds(engineId?: string): Promise<string[]> {
    const snapshot = await this.loadAuthoritativeSnapshot()
    if (!snapshot) return []
    this.assertUniqueMemberOwnership(snapshot)
    if (!engineId) return snapshot.folders.flatMap(listFolderEngineMemberSessionIds)
    return snapshot.folders.flatMap((folder) =>
      (folder.memberExecutionBindings ?? [])
        .filter((binding) => binding.engineId === engineId)
        .map((binding) => binding.memberSessionId)
        .filter((memberSessionId) => folder.memberSessionIds.includes(memberSessionId))
    )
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

  private parseSnapshot(
    raw: string,
    options: { strictExecutionBindings?: boolean } = {}
  ): Nullable<ChatFolderRegistrySnapshot> {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch (error) {
      this.log.warn('failed to parse folder registry', { error })
      return null
    }
    return normalizeFolderSnapshot(parsed, Date.now(), options)
  }

  private assertExecutionBindingsImmutable(
    previous: Nullable<ChatFolderRegistrySnapshot>,
    next: ChatFolderRegistrySnapshot
  ): void {
    this.assertNewExecutionBindingProjectRoots(previous, next)
    if (!previous) return
    this.assertUniqueMemberOwnership(previous)
    // 同一成员只要在前后快照都存在，它的执行体绑定就必须逐字不变。
    const previousMemberBindings = memberExecutionBindings(previous)
    const nextMemberBindings = memberExecutionBindings(next)
    for (const [memberSessionId, beforeBinding] of previousMemberBindings) {
      if (!nextMemberBindings.has(memberSessionId)) continue
      const nextBinding = nextMemberBindings.get(memberSessionId)
      if (JSON.stringify(beforeBinding) !== JSON.stringify(nextBinding))
        throw userFacingError(
          'VALIDATION',
          '既有会话不能跨 Solo/引擎边界或更换引擎绑定；请新建 folder。',
          { key: 'errors.chatFolder.memberBindingImmutable' },
          { context: { memberSessionId } }
        )
    }
  }

  private assertNewExecutionBindingProjectRoots(
    previous: Nullable<ChatFolderRegistrySnapshot>,
    next: ChatFolderRegistrySnapshot
  ): void {
    const previousMembers = new Set(
      previous?.folders.flatMap((folder) => folder.memberSessionIds) ?? []
    )
    // 校验本次新出现的每一条成员绑定。
    const pendingRoots: Array<{ folderId: string; workspaceRoot: string }> = next.folders.flatMap(
      (folder) =>
        (folder.memberExecutionBindings ?? [])
          .filter((entry) => !previousMembers.has(entry.memberSessionId))
          .map((entry) => ({ folderId: folder.id, workspaceRoot: entry.workspaceRoot }))
    )
    for (const pending of pendingRoots) {
      const { folderId, workspaceRoot } = pending
      if (!workspaceRoot) continue

      let canonicalRoot: string
      try {
        const stats = statSync(workspaceRoot)
        if (!stats.isDirectory())
          throw userFacingError(
            'VALIDATION',
            '外部引擎 workspaceRoot 必须是已存在的目录。',
            { key: 'errors.chatFolder.workspaceRootNotDirectory', params: { workspaceRoot } },
            { context: { folderId, workspaceRoot } }
          )
        canonicalRoot = realpathSync(workspaceRoot)
      } catch (error) {
        if (error instanceof AppError) throw error
        throw userFacingError(
          'VALIDATION',
          '外部引擎 workspaceRoot 不存在或不可访问。',
          { key: 'errors.chatFolder.workspaceRootUnreachable', params: { workspaceRoot } },
          { cause: error, context: { folderId, workspaceRoot } }
        )
      }

      const canonicalHome = realpathSync(homedir())
      if (canonicalRoot === parse(canonicalRoot).root || canonicalRoot === canonicalHome)
        throw userFacingError(
          'VALIDATION',
          '外部引擎 workspaceRoot 不能是文件系统根目录或用户主目录；请选择具体项目目录。',
          {
            key: 'errors.chatFolder.workspaceRootTooBroad',
            params: { workspaceRoot: canonicalRoot },
          },
          { context: { folderId, workspaceRoot: canonicalRoot } }
        )
    }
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

  /**
   * 执行路由/绑定写入使用的严格读：文件存在却不可读或损坏时必须 fail-closed，
   * 不能把“权威源失效”降成“没有绑定”后误进 Solo。
   */
  private async loadAuthoritativeSnapshot(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    const path = this.resolveRegistryPath()
    let raw: string
    try {
      raw = await readFile(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw userFacingError(
        'EXECUTION_FAILED',
        '无法读取 folders.json，已拒绝执行体路由。',
        { key: 'errors.chatFolder.registryUnavailable' },
        { cause: error }
      )
    }
    const snapshot = this.parseSnapshot(raw, { strictExecutionBindings: true })
    if (!snapshot)
      throw userFacingError('INVARIANT', 'folders.json 无效，已拒绝执行体路由。', {
        key: 'errors.chatFolder.registryUnavailable',
      })
    return snapshot
  }

  private loadAuthoritativeSnapshotSync(): Nullable<ChatFolderRegistrySnapshot> {
    const path = this.resolveRegistryPath()
    let raw: string
    try {
      raw = readFileSync(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw userFacingError(
        'EXECUTION_FAILED',
        '无法读取 folders.json，已拒绝执行体写入。',
        { key: 'errors.chatFolder.registryUnavailable' },
        { cause: error }
      )
    }
    const snapshot = this.parseSnapshot(raw, { strictExecutionBindings: true })
    if (!snapshot)
      throw userFacingError('INVARIANT', 'folders.json 无效，已拒绝执行体写入。', {
        key: 'errors.chatFolder.registryUnavailable',
      })
    return snapshot
  }
}
