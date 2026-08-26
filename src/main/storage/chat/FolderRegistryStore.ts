import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, parse, resolve } from 'node:path'

import type { ChatFolderRegistryEntry, ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import {
  isArray,
  isNonBlankString,
  isNumber,
  isPresent,
  isString,
  Log,
  numberOrNull,
  toNullable,
  toOptional,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros-ai/core/utils/FilePersistence'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

import {
  listFolderEngineMemberSessionIds,
  resolveMemberExecutionBinding,
} from '../../../shared/chat/folderExecutionBinding'
import { userFacingError } from '../../../shared/errors/UserFacingError'
import { storagePathService } from '../core/PathService'
import { KeyedSerialQueue } from '../core/SerialQueue'

const FolderRegistrySchemaVersion = 1

/** folders.json 是单文件全局资源，没有天然的分片键，写队列取常量键。 */
const FolderRegistryWriteKey = 'folders'

/**
 * folder 注册表存储（storage/chat/folders.json）。
 *
 * folder（虚拟文件夹/会话组）的唯一落盘真值：title/pin/排序/成员列表/活跃成员都在这里，
 * 成员会话 manifest 不再反范式复制这些字段。文件损坏或缺失时返回 null，
 * renderer 会回退到「从成员 folderId 分组重建」的兜底路径。
 */
class ChatFolderRegistryStore {
  private readonly log = Log.tag('ChatFolderRegistryStore')

  /**
   * 写串行队列：`save()` 是标准的读-改-写，中间那个 `await`（不可变性校验的权威读）就是竞态窗口。
   * 并发两次 save 时后写方读到的是前写方落盘**之前**的快照——绑定不可变校验在它眼里无事发生
   * （安全不变量被绕过），落盘又把前写方的文件夹结构整体覆盖（lost update）。
   */
  private readonly writes = new KeyedSerialQueue()

  constructor(
    private readonly resolveRegistryPath: () => string = () =>
      storagePathService.getChatFoldersRegistryPath()
  ) {}

  public async save(snapshot: ChatFolderRegistrySnapshot): Promise<void> {
    await this.writes.run(FolderRegistryWriteKey, async () => {
      const normalized = this.normalizeSnapshot(snapshot, { strictExecutionBindings: true })
      if (!normalized)
        throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
          key: 'errors.chatFolder.snapshotInvalid',
        })
      this.assertUniqueMemberOwnership(normalized)
      this.assertExecutionBindingsImmutable(await this.loadAuthoritativeSnapshot(), normalized)
      await writeJsonFileAtomically(this.resolveRegistryPath(), normalized, {
        trailingNewline: true,
      })
    })
  }

  /**
   * beforeunload 同步保存。
   *
   * 同步方法进不了 Promise 队列，所以它与 `save()` 之间仍有一条窄窗口：异步写已完成权威读、
   * 尚未落盘时，本方法写下的内容会被随后落地的异步写覆盖。本方法自身的读-改-写是原子的
   * （同步 IO 期间事件循环不推进），窗口只存在于「同步保存与在途异步保存交叠」这一种情形。
   * 根治要么让写队列可同步排空，要么按判决让同步 IPC 落盘整体退役。
   */
  public saveSync(snapshot: ChatFolderRegistrySnapshot): void {
    const normalized = this.normalizeSnapshot(snapshot, { strictExecutionBindings: true })
    if (!normalized)
      throw userFacingError('VALIDATION', 'folder 注册表快照无效，已拒绝写入 folders.json。', {
        key: 'errors.chatFolder.snapshotInvalid',
      })
    this.assertUniqueMemberOwnership(normalized)
    this.assertExecutionBindingsImmutable(this.loadAuthoritativeSnapshotSync(), normalized)
    writeJsonFileAtomicallySync(this.resolveRegistryPath(), normalized, {
      trailingNewline: true,
    })
  }

  public async load(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    const raw = await readFile(this.resolveRegistryPath(), 'utf-8').catch(() => null)
    return raw ? this.parseSnapshot(raw) : null
  }

  /**
   * 主进程权威路由：只按 folders.json 的成员关系解析，renderer payload/space 均不参与。
   *
   * 绑定属于**工作区**不属于文件夹（2026-08-07）：解析规则住在 `shared/chat`，与 renderer 共用
   * 一份实现——两处各写一遍的后果是「界面显示归 Claude，主进程路由给 Velar」。
   */
  public async resolveExecutionBinding(
    memberSessionId: string
  ): Promise<Nullable<NonNullable<ChatFolderRegistryEntry['executionBinding']>>> {
    const snapshot = await this.loadAuthoritativeSnapshot()
    const matches = snapshot?.folders.filter((entry) =>
      entry.memberSessionIds.includes(memberSessionId)
    )
    if (!matches?.length) return null
    if (matches.length > 1)
      throw new AppError(
        'INVARIANT',
        'folders.json 中同一成员归属多个 folder，拒绝猜测执行体路由。',
        undefined,
        { memberSessionId, folderIds: matches.map((folder) => folder.id) }
      )
    const folder = matches[0]
    return folder ? resolveMemberExecutionBinding(folder, memberSessionId) : null
  }

  /** 启用门关闭时的权威清单：所有 engine folder 成员都必须收敛 WAL，即使尚未创建 driver。 */
  public async listEngineMemberSessionIds(): Promise<string[]> {
    const snapshot = await this.loadAuthoritativeSnapshot()
    if (!snapshot) return []
    this.assertUniqueMemberOwnership(snapshot)
    return snapshot.folders.flatMap(listFolderEngineMemberSessionIds)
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
    return this.normalizeSnapshot(parsed, options)
  }

  private normalizeSnapshot(
    value: unknown,
    options: { strictExecutionBindings?: boolean } = {}
  ): Nullable<ChatFolderRegistrySnapshot> {
    const record = asRecord(value)
    if (!record || record.version !== FolderRegistrySchemaVersion) return null
    if (!isArray(record.folders)) return null

    const folders = record.folders
      .map((entry) => this.normalizeEntry(entry, options))
      .filter((entry): entry is ChatFolderRegistryEntry => !!entry)
      .filter((entry) => entry.memberSessionIds.length > 0)

    const activeFolderId = isString(record.activeFolderId) ? record.activeFolderId : ''

    return {
      version: FolderRegistrySchemaVersion,
      activeFolderId: folders.some((folder) => folder.id === activeFolderId)
        ? activeFolderId
        : '',
      folders,
      updatedAt: isNumber(record.updatedAt) ? record.updatedAt : Date.now(),
    }
  }

  private normalizeEntry(
    value: unknown,
    options: { strictExecutionBindings?: boolean } = {}
  ): Nullable<ChatFolderRegistryEntry> {
    const record = asRecord(value)
    if (!record) return null

    const id = trimmedStringOrEmpty(record.id)
    if (!id) return null
    const executionBinding = this.normalizeExecutionBinding(record.executionBinding)
    if (isPresent(record.executionBinding) && !executionBinding) {
      if (options.strictExecutionBindings)
        throw new AppError(
          'INVARIANT',
          'folders.json 含有非法 executionBinding，已拒绝执行体路由。',
          undefined,
          { folderId: id }
        )
      return null
    }

    const memberSessionIds = isArray(record.memberSessionIds)
      ? record.memberSessionIds.filter((memberId): memberId is string => isNonBlankString(memberId))
      : []
    const memberSessionIdSet = new Set(memberSessionIds)
    const memberExecutionBindings = this.normalizeMemberExecutionBindings(
      record.memberExecutionBindings,
      { folderId: id, memberSessionIdSet, strict: !!options.strictExecutionBindings }
    )
    // 绑定本体非法 = 权威源坏了，与 folder 级同款 fail-closed（见上）：宽容读到这里就得停，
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
      // 注：存量 folders.json 里的 `surfaceScope`/`kind` 死轴在这里被**读时丢弃**（不迁移文件）：
      // 归一化只写回本对象列出的字段，旧字段读进来即消失，下一次落盘自然不再出现。
      archivedMembers,
      executionBinding,
      memberExecutionBindings,
      createdAt: isNumber(record.createdAt) ? record.createdAt : Date.now(),
      updatedAt: isNumber(record.updatedAt) ? record.updatedAt : Date.now(),
      memberSessionIds,
      activeMemberSessionId: isString(record.activeMemberSessionId)
        ? record.activeMemberSessionId
        : (memberSessionIds[0] ?? ''),
    } satisfies Record<keyof ChatFolderRegistryEntry, unknown>
  }

  /**
   * 成员级执行体绑定的归一化（**写入面唯一权威**，见 shared/chat/folderExecutionBinding）。
   *
   * 绑定本体按 folder 级同款规则逐条校验；非法时返回 null 让调用方走 fail-closed 分支。
   * 孤儿绑定（指不到本 folder 成员）与重复成员静默丢弃：与 `archivedMembers` 同款，
   * 它们影响不到路由——路由是先按成员归属找 folder，再在 folder 内查表。
   */
  private normalizeMemberExecutionBindings(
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
      const binding = this.normalizeExecutionBinding(entry)
      if (!binding) {
        if (context.strict)
          throw new AppError(
            'INVARIANT',
            'folders.json 含有非法 memberExecutionBindings，已拒绝执行体路由。',
            undefined,
            { folderId: context.folderId, memberSessionId }
          )
        return null
      }
      boundMemberIds.add(memberSessionId)
      bindings.push({ memberSessionId, ...binding })
    }
    return bindings
  }

  private normalizeExecutionBinding(value: unknown): ChatFolderRegistryEntry['executionBinding'] {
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

  private assertExecutionBindingsImmutable(
    previous: Nullable<ChatFolderRegistrySnapshot>,
    next: ChatFolderRegistrySnapshot
  ): void {
    this.assertNewExecutionBindingProjectRoots(previous, next)
    if (!previous) return
    this.assertUniqueMemberOwnership(previous)
    const previousById = new Map(previous.folders.map((folder) => [folder.id, folder]))
    for (const folder of next.folders) {
      const before = previousById.get(folder.id)
      if (!before) continue
      const beforeBinding = JSON.stringify(before.executionBinding ?? null)
      const nextBinding = JSON.stringify(folder.executionBinding ?? null)
      if (beforeBinding !== nextBinding)
        throw userFacingError(
          'VALIDATION',
          'folder 执行体绑定创建后不可变；切换 Solo/引擎或更换引擎必须新建 folder。',
          { key: 'errors.chatFolder.folderBindingImmutable' },
          { context: { folderId: folder.id } }
        )
    }

    // 只锁 folder 还不够：renderer 若把一个既有 Solo 成员挪进 engine folder，仍能间接换执行体。
    // 因此同一成员只要在前后快照都存在，它看到的执行体绑定也必须逐字不变。
    const previousMemberBindings = this.memberExecutionBindings(previous)
    const nextMemberBindings = this.memberExecutionBindings(next)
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
    const previousFolderIds = new Set(previous?.folders.map((folder) => folder.id) ?? [])
    // 校验对象 = **本次新出现的每一条绑定**：folder 级看新 folder，成员级看新成员。
    // 只看新 folder 会漏掉「在既有 folder 里新建一个外部 agent 工作区」这条路径——
    // 那正是绑定下沉之后的主路径。
    const pendingRoots: Array<{ folderId: string; workspaceRoot: string }> = next.folders.flatMap(
      (folder) => [
        ...(folder.executionBinding && !previousFolderIds.has(folder.id)
          ? [{ folderId: folder.id, workspaceRoot: folder.executionBinding.workspaceRoot }]
          : []),
        ...(folder.memberExecutionBindings ?? [])
          .filter((entry) => !previousMembers.has(entry.memberSessionId))
          .map((entry) => ({ folderId: folder.id, workspaceRoot: entry.workspaceRoot })),
      ]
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
          { key: 'errors.chatFolder.workspaceRootTooBroad', params: { workspaceRoot: canonicalRoot } },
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
   * 逐成员的**生效**绑定（成员级优先、回落 folder 级）。不可变性校验按它比对：
   * 成员挪去别的 folder、或有人给既有成员补一条绑定，都会在这里被抓住。
   */
  private memberExecutionBindings(
    snapshot: ChatFolderRegistrySnapshot
  ): Map<string, ChatFolderRegistryEntry['executionBinding']> {
    const bindings = new Map<string, ChatFolderRegistryEntry['executionBinding']>()
    for (const folder of snapshot.folders)
      for (const memberSessionId of folder.memberSessionIds)
        bindings.set(memberSessionId, toOptional(resolveMemberExecutionBinding(folder, memberSessionId)))
    return bindings
  }

  /**
   * 执行路由/绑定写入使用的严格读：文件存在却不可读或损坏时必须 fail-closed，
   * 不能把“权威源失效”降成“没有绑定”后误进 Solo。
   */
  private async loadAuthoritativeSnapshot(): Promise<Nullable<ChatFolderRegistrySnapshot>> {
    const path = this.resolveRegistryPath()
    if (!existsSync(path)) return null
    let raw: string
    try {
      raw = await readFile(path, 'utf-8')
    } catch (error) {
      throw new AppError('EXECUTION_FAILED', '无法读取 folders.json，已拒绝执行体路由。', error)
    }
    const snapshot = this.parseSnapshot(raw, { strictExecutionBindings: true })
    if (!snapshot) throw new AppError('INVARIANT', 'folders.json 无效，已拒绝执行体路由。')
    return snapshot
  }

  private loadAuthoritativeSnapshotSync(): Nullable<ChatFolderRegistrySnapshot> {
    const path = this.resolveRegistryPath()
    if (!existsSync(path)) return null
    let raw: string
    try {
      raw = readFileSync(path, 'utf-8')
    } catch (error) {
      throw new AppError('EXECUTION_FAILED', '无法读取 folders.json，已拒绝执行体写入。', error)
    }
    const snapshot = this.parseSnapshot(raw, { strictExecutionBindings: true })
    if (!snapshot) throw new AppError('INVARIANT', 'folders.json 无效，已拒绝执行体写入。')
    return snapshot
  }
}

export { ChatFolderRegistryStore }
