import { readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  ChatSessionWidgetArtifactVersion,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import { Log } from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import { createSnapshotWriteQueue } from '../../infrastructure/storage/SnapshotWriteQueue'
import { type SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import { unreferencedJsonFiles } from '../../utils/history'
import type {
  StoredMessagePayloadBlob,
  StoredToolPayloadBlob,
  StoredWidgetArtifactPayloadBlob,
  SaveSessionPayloadOptions,
} from '../../domain/types/HistoryTypes'
import {
  payloadReadError,
  getBlobPath,
  hashKey,
  isEmptySnapshot,
  emptySnapshot,
  normalizeSnapshot,
  optionalWidgetArtifacts,
  parseMessagePayloadBlob,
  parseToolPayloadBlob,
  parseWidgetArtifactPayloadBlob,
  PayloadRootDirectoryName,
  UserMessagePayloadDirectoryName,
  AssistantMessagePayloadDirectoryName,
  ToolPayloadDirectoryName,
  WidgetArtifactPayloadDirectoryName,
  PayloadBlobVersion,
} from '../../domain/rules/HistoryPayloads'
/** 路径、展示摘要和运行期载荷保留策略由组装层注入。 */
export interface ChatPayloadStoreOptions {
  resolveArchivePath(sessionId: string): string
  compactToolResult(value: unknown): unknown
  preserveRuntimePayloads(
    existing: ChatSessionPayloadSnapshot,
    next: ChatSessionPayloadSnapshot
  ): ChatSessionPayloadSnapshot
}
/** 产品载荷读写与会话准入。 */
export interface ChatPayloadStoreApi {
  closeSessionWrites(sessionId: string): Promise<void>
  saveSessionPayloads(
    snapshot: ChatSessionPayloadSnapshot,
    options?: SaveSessionPayloadOptions
  ): Promise<void>
  saveSessionPayloadsSync(
    snapshot: ChatSessionPayloadSnapshot,
    options?: SaveSessionPayloadOptions
  ): void
  mutateSessionPayloads(
    sessionId: string,
    mutate: (
      snapshot: ChatSessionPayloadSnapshot
    ) => Promise<Nullable<ChatSessionPayloadSnapshot>> | Nullable<ChatSessionPayloadSnapshot>
  ): Promise<void>
  loadSessionPayloads(sessionId: string): Promise<ChatSessionPayloadSnapshot>
  loadToolPayload(sessionId: string, key: string): Promise<Nullable<ChatSessionToolResultPayload>>
}

export class ChatPayloadStore implements ChatPayloadStoreApi {
  constructor(private readonly options: ChatPayloadStoreOptions) {}
  private readonly sessionWrites = createSnapshotWriteQueue()

  /** 删除前封闭该会话的快照和读改写，排空暂存；之后的工具结果不能复活成员目录。 */
  public closeSessionWrites(sessionId: string): Promise<void> {
    return this.sessionWrites.close(sessionId.trim())
  }

  /**
   * 异步保存整包 workspace payload snapshot。
   * @param options.preserveRuntimePayloads 见 {@link SaveSessionPayloadOptions}
   */
  public async saveSessionPayloads(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const requested = structuredClone(snapshot)
    const preserveOptions = { ...options }
    await this.sessionWrites.run(requested.sessionId.trim(), (batch) =>
      this.saveSessionPayloadsNow(requested, batch, preserveOptions)
    )
  }

  private async saveSessionPayloadsNow(
    snapshot: ChatSessionPayloadSnapshot,
    batch: SnapshotWriteBatchApi,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const normalized = await this.normalizeSnapshotForSave(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (isEmptySnapshot(normalized)) {
      batch.remove(root, true)
      batch.afterCommit(() => this.removeSessionWorkspaceIfEmptySync(normalized.sessionId))
      return
    }

    await batch.prepareAll([
      mkdir(this.getUserMessagePayloadDir(normalized.sessionId), {
        recursive: true,
      }),
      mkdir(this.getAssistantMessagePayloadDir(normalized.sessionId), {
        recursive: true,
      }),
      mkdir(this.getToolPayloadDir(normalized.sessionId), {
        recursive: true,
      }),
      mkdir(this.getWidgetArtifactPayloadDir(normalized.sessionId), {
        recursive: true,
      }),
    ])

    await batch.prepareAll([
      this.writeMessageBlobs(
        this.getUserMessagePayloadDir(normalized.sessionId),
        normalized.userMessages,
        batch
      ),
      this.writeMessageBlobs(
        this.getAssistantMessagePayloadDir(normalized.sessionId),
        normalized.assistantMessages,
        batch
      ),
      this.writeToolBlobs(
        this.getToolPayloadDir(normalized.sessionId),
        normalized.toolResults,
        batch
      ),
      this.writeWidgetArtifactBlobs(
        this.getWidgetArtifactPayloadDir(normalized.sessionId),
        normalized.widgetArtifacts ?? {},
        batch
      ),
    ])
  }

  /**
   * beforeunload 同步保存；逻辑同 {@link saveSessionPayloads}。
   *
   * 同步提交换代，较早的全量快照不能继续发布或清理 blob；工具结果的读改写会基于最新盘面重算。
   */
  public saveSessionPayloadsSync(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): void {
    this.sessionWrites.runSync(snapshot.sessionId.trim(), () =>
      this.saveSessionPayloadsSyncNow(snapshot, options)
    )
  }

  private saveSessionPayloadsSyncNow(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): void {
    const normalized = this.normalizeSnapshotForSaveSync(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (isEmptySnapshot(normalized)) {
      rmSync(root, { recursive: true, force: true })
      this.removeSessionWorkspaceIfEmptySync(normalized.sessionId)
      return
    }

    this.writeMessageBlobsSync(
      this.getUserMessagePayloadDir(normalized.sessionId),
      normalized.userMessages
    )
    this.writeMessageBlobsSync(
      this.getAssistantMessagePayloadDir(normalized.sessionId),
      normalized.assistantMessages
    )
    this.writeToolBlobsSync(this.getToolPayloadDir(normalized.sessionId), normalized.toolResults)
    this.writeWidgetArtifactBlobsSync(
      this.getWidgetArtifactPayloadDir(normalized.sessionId),
      normalized.widgetArtifacts ?? {}
    )
  }

  /**
   * **队列内**的读改写：在同一个串行槽位里读最新快照、交给 `mutate` 合并、再整包落盘。
   *
   * 为什么必须有这个原语：`save` 在队列内，`load` 却不在。调用方按"读快照 → 合并 → 写回"
   * 三步走时，读到的是别人落盘**之前**的快照，而写回时 GC 以「本次快照的键集」为准清目录——
   * 于是并发落盘的工具 blob 被当成孤儿删掉（`context:recall` 从此 found=false，转录里工具卡
   * 还在、正文没了）。把三步收进队列，读到的必然是最新盘面，GC 的键集也就必然是全集。
   *
   * `mutate` 返回 null = 无改动。同步保存插入时会重新读取盘面并调用 mutate；回调只做数据合并，
   * 不可执行命令、模型请求或其他外部副作用。这样在途工具结果不会被新的 UI 快照丢弃。
   */
  public async mutateSessionPayloads(
    sessionId: string,
    mutate: (
      snapshot: ChatSessionPayloadSnapshot
    ) => Promise<Nullable<ChatSessionPayloadSnapshot>> | Nullable<ChatSessionPayloadSnapshot>
  ): Promise<void> {
    const normalizedSessionId = sessionId.trim()
    return this.sessionWrites.update(normalizedSessionId, async (batch) => {
      const current = await this.loadSessionPayloads(normalizedSessionId)
      const next = await mutate(current)
      if (!next) return
      if (next.sessionId.trim() !== normalizedSessionId)
        throw userFacingError('VALIDATION', '载荷快照与目标会话不一致。', {
          key: 'errors.storage.payloadSessionMismatch',
        })

      // 已在队列内，直接走 *Now：再进一次 run 会自死锁（同 key 等自己）。
      await this.saveSessionPayloadsNow(next, batch)
    })
  }

  /**
   * 加载会话全部 payload blob，组装为 {@link ChatSessionPayloadSnapshot}。
   * 空 sessionId 返回空三表结构。
   */
  public async loadSessionPayloads(sessionId: string): Promise<ChatSessionPayloadSnapshot> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return emptySnapshot(normalizedSessionId)

    const widgetArtifacts = await this.loadWidgetArtifactBlobs(
      this.getWidgetArtifactPayloadDir(normalizedSessionId)
    )
    return {
      sessionId: normalizedSessionId,
      userMessages: await this.loadMessageBlobs(
        this.getUserMessagePayloadDir(normalizedSessionId),
        'user'
      ),
      assistantMessages: await this.loadMessageBlobs(
        this.getAssistantMessagePayloadDir(normalizedSessionId),
        'assistant'
      ),
      toolResults: await this.loadToolBlobs(this.getToolPayloadDir(normalizedSessionId)),
      ...optionalWidgetArtifacts(widgetArtifacts),
    }
  }

  /** 读取单个工具 payload blob；用于 Context OS 按 handle 展开，避免为一个结果扫描整包 payload。 */
  public async loadToolPayload(
    sessionId: string,
    key: string
  ): Promise<Nullable<ChatSessionToolResultPayload>> {
    const normalizedSessionId = sessionId.trim()
    const normalizedKey = key.trim()
    if (!normalizedSessionId || !normalizedKey) return null

    const raw = await this.readBlob(
      getBlobPath(this.getToolPayloadDir(normalizedSessionId), normalizedKey)
    )
    if (!raw) return null

    const entry = this.normalizeToolBlob(raw)
    if (!entry) return null

    const [storedKey, payload] = entry
    return storedKey === normalizedKey ? payload : null
  }

  /** 同步加载 payload snapshot，供 beforeunload 与 normalizeSnapshotForSaveSync 使用。 */
  private loadSessionPayloadsSync(sessionId: string): ChatSessionPayloadSnapshot {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return emptySnapshot(normalizedSessionId)

    const widgetArtifacts = this.loadWidgetArtifactBlobsSync(
      this.getWidgetArtifactPayloadDir(normalizedSessionId)
    )
    return {
      sessionId: normalizedSessionId,
      userMessages: this.loadMessageBlobsSync(
        this.getUserMessagePayloadDir(normalizedSessionId),
        'user'
      ),
      assistantMessages: this.loadMessageBlobsSync(
        this.getAssistantMessagePayloadDir(normalizedSessionId),
        'assistant'
      ),
      toolResults: this.loadToolBlobsSync(this.getToolPayloadDir(normalizedSessionId)),
      ...optionalWidgetArtifacts(widgetArtifacts),
    }
  }

  /** 异步写入 user/assistant message blob 集合并清理 orphan 文件。 */
  private async writeMessageBlobs(
    dir: string,
    messages: Record<string, SerializedMessage>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const keys = new Set(Object.keys(messages))
    await batch.prepareAll(
      Object.entries(messages).map(([key, message]) =>
        this.writeJsonBlobIfChanged(
          getBlobPath(dir, key),
          {
            version: PayloadBlobVersion,
            key,
            message,
          } satisfies StoredMessagePayloadBlob,
          batch
        )
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys, batch)
  }

  /** {@link writeMessageBlobs} 同步版。 */
  private writeMessageBlobsSync(dir: string, messages: Record<string, SerializedMessage>): void {
    const keys = new Set(Object.keys(messages))
    for (const [key, message] of Object.entries(messages)) {
      this.writeJsonBlobIfChangedSync(getBlobPath(dir, key), {
        version: PayloadBlobVersion,
        key,
        message,
      } satisfies StoredMessagePayloadBlob)
    }
    this.deleteUnreferencedBlobsSync(dir, keys)
  }

  /** 异步写入 tool result blob 集合并清理 orphan 文件。 */
  private async writeToolBlobs(
    dir: string,
    toolResults: Record<string, ChatSessionToolResultPayload>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const keys = new Set(Object.keys(toolResults))
    await batch.prepareAll(
      Object.entries(toolResults).map(([key, payload]) =>
        this.writeJsonBlobIfChanged(
          getBlobPath(dir, key),
          {
            version: PayloadBlobVersion,
            key,
            payload,
          } satisfies StoredToolPayloadBlob,
          batch
        )
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys, batch)
  }

  /** {@link writeToolBlobs} 同步版。 */
  private writeToolBlobsSync(
    dir: string,
    toolResults: Record<string, ChatSessionToolResultPayload>
  ): void {
    const keys = new Set(Object.keys(toolResults))
    for (const [key, payload] of Object.entries(toolResults)) {
      this.writeJsonBlobIfChangedSync(getBlobPath(dir, key), {
        version: PayloadBlobVersion,
        key,
        payload,
      } satisfies StoredToolPayloadBlob)
    }
    this.deleteUnreferencedBlobsSync(dir, keys)
  }

  /** 异步写入 widget artifact 版本 blob 集合并清理 orphan 文件。 */
  private async writeWidgetArtifactBlobs(
    dir: string,
    artifacts: Record<string, ChatSessionWidgetArtifactVersion>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const keys = new Set(Object.keys(artifacts))
    await batch.prepareAll(
      Object.entries(artifacts).map(([key, artifact]) =>
        this.writeJsonBlobIfChanged(
          getBlobPath(dir, key),
          {
            version: PayloadBlobVersion,
            key,
            artifact,
          } satisfies StoredWidgetArtifactPayloadBlob,
          batch
        )
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys, batch)
  }

  /** {@link writeWidgetArtifactBlobs} 同步版。 */
  private writeWidgetArtifactBlobsSync(
    dir: string,
    artifacts: Record<string, ChatSessionWidgetArtifactVersion>
  ): void {
    const keys = new Set(Object.keys(artifacts))
    for (const [key, artifact] of Object.entries(artifacts)) {
      this.writeJsonBlobIfChangedSync(getBlobPath(dir, key), {
        version: PayloadBlobVersion,
        key,
        artifact,
      } satisfies StoredWidgetArtifactPayloadBlob)
    }
    this.deleteUnreferencedBlobsSync(dir, keys)
  }

  /** 扫描目录加载 message blob，校验 role 与 schema version。 */
  private async loadMessageBlobs(
    dir: string,
    expectedRole: SerializedMessage['role']
  ): Promise<Record<string, SerializedMessage>> {
    const files = await this.listBlobFiles(dir)
    const entries = await Promise.all(
      files.map(async (file) => {
        const raw = await this.readBlob(join(dir, file))
        return raw ? this.normalizeMessageBlob(raw, expectedRole) : null
      })
    )
    return Object.fromEntries(
      entries.filter((entry): entry is [string, SerializedMessage] => !!entry)
    )
  }

  /** {@link loadMessageBlobs} 同步版。 */
  private loadMessageBlobsSync(
    dir: string,
    expectedRole: SerializedMessage['role']
  ): Record<string, SerializedMessage> {
    return Object.fromEntries(
      this.listBlobFilesSync(dir)
        .map((file) =>
          this.normalizeMessageBlob(readFileSync(join(dir, file), 'utf-8'), expectedRole)
        )
        .filter((entry): entry is [string, SerializedMessage] => !!entry)
    )
  }

  /** 扫描目录加载 tool result blob。 */
  private async loadToolBlobs(dir: string): Promise<Record<string, ChatSessionToolResultPayload>> {
    const files = await this.listBlobFiles(dir)
    const entries = await Promise.all(
      files.map(async (file) => {
        const raw = await this.readBlob(join(dir, file))
        return raw ? this.normalizeToolBlob(raw) : null
      })
    )
    return Object.fromEntries(
      entries.filter((entry): entry is [string, ChatSessionToolResultPayload] => !!entry)
    )
  }

  /** {@link loadToolBlobs} 同步版。 */
  private loadToolBlobsSync(dir: string): Record<string, ChatSessionToolResultPayload> {
    return Object.fromEntries(
      this.listBlobFilesSync(dir)
        .map((file) => this.normalizeToolBlob(readFileSync(join(dir, file), 'utf-8')))
        .filter((entry): entry is [string, ChatSessionToolResultPayload] => !!entry)
    )
  }

  /** 扫描目录加载 widget artifact 版本 blob。 */
  private async loadWidgetArtifactBlobs(
    dir: string
  ): Promise<Record<string, ChatSessionWidgetArtifactVersion>> {
    const files = await this.listBlobFiles(dir)
    const entries = await Promise.all(
      files.map(async (file) => {
        const raw = await this.readBlob(join(dir, file))
        return raw ? this.normalizeWidgetArtifactBlob(raw) : null
      })
    )
    return Object.fromEntries(
      entries.filter((entry): entry is [string, ChatSessionWidgetArtifactVersion] => !!entry)
    )
  }

  /** {@link loadWidgetArtifactBlobs} 同步版。 */
  private loadWidgetArtifactBlobsSync(
    dir: string
  ): Record<string, ChatSessionWidgetArtifactVersion> {
    return Object.fromEntries(
      this.listBlobFilesSync(dir)
        .map((file) => this.normalizeWidgetArtifactBlob(readFileSync(join(dir, file), 'utf-8')))
        .filter((entry): entry is [string, ChatSessionWidgetArtifactVersion] => !!entry)
    )
  }

  /** 解析单条 message blob JSON；version/role 不匹配则丢弃。 */
  private normalizeMessageBlob(
    raw: string,
    expectedRole: SerializedMessage['role']
  ): Nullable<[string, SerializedMessage]> {
    try {
      return parseMessagePayloadBlob(raw, expectedRole)
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse message payload blob', { error })
      return null
    }
  }

  /** 解析单条 tool blob JSON；必填字段缺失则丢弃。 */
  private normalizeToolBlob(raw: string): Nullable<[string, ChatSessionToolResultPayload]> {
    try {
      return parseToolPayloadBlob(raw, this.options.compactToolResult)
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse tool payload blob', { error })
      return null
    }
  }

  /** 解析单条 widget artifact blob；必填字段缺失则丢弃。 */
  private normalizeWidgetArtifactBlob(
    raw: string
  ): Nullable<[string, ChatSessionWidgetArtifactVersion]> {
    try {
      return parseWidgetArtifactPayloadBlob(raw)
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse widget artifact payload blob', { error })
      return null
    }
  }

  /** 删除目录中 snapshot 未引用的 orphan blob（按 sha256(key).json 文件名）。 */
  private async deleteUnreferencedBlobs(
    dir: string,
    keys: Set<string>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const referenced = new Set(Array.from(keys, (key) => `${hashKey(key)}.json`))
    const files = await this.listBlobFiles(dir)
    for (const file of unreferencedJsonFiles(files, referenced)) batch.remove(join(dir, file))
  }

  /** {@link deleteUnreferencedBlobs} 同步版。 */
  private deleteUnreferencedBlobsSync(dir: string, keys: Set<string>): void {
    const referenced = new Set(Array.from(keys, (key) => `${hashKey(key)}.json`))
    for (const file of unreferencedJsonFiles(this.listBlobFilesSync(dir), referenced))
      rmSync(join(dir, file), { force: true })
  }

  /** 列出目录下 `.json` blob 文件名。 */
  private async listBlobFiles(dir: string): Promise<string[]> {
    try {
      return (await readdir(dir)).filter((name) => name.endsWith('.json'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw payloadReadError(dir, error)
    }
  }

  /** 内容未变则 skip 写盘，避免无意义 mtime 更新。 */
  private async writeJsonBlobIfChanged<T>(
    path: string,
    payload: T,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const content = JSON.stringify(payload)
    const existing = await this.readBlob(path)
    if (existing === content) return
    await batch.stageJson(path, payload)
  }

  /** {@link writeJsonBlobIfChanged} 同步版。 */
  private writeJsonBlobIfChangedSync<T>(path: string, payload: T): void {
    const content = JSON.stringify(payload)
    if (this.readBlobSync(path) === content) return
    writeJsonFileAtomicallySync(path, payload)
  }

  /** 成员 archive/ 存档区下 payloads/ 根路径。 */
  private getPayloadRootPath(sessionId: string): string {
    return join(this.options.resolveArchivePath(sessionId), PayloadRootDirectoryName)
  }
  private getUserMessagePayloadDir(sessionId: string): string {
    return join(this.getPayloadRootPath(sessionId), UserMessagePayloadDirectoryName)
  }
  private getAssistantMessagePayloadDir(sessionId: string): string {
    return join(this.getPayloadRootPath(sessionId), AssistantMessagePayloadDirectoryName)
  }
  private getToolPayloadDir(sessionId: string): string {
    return join(this.getPayloadRootPath(sessionId), ToolPayloadDirectoryName)
  }
  private getWidgetArtifactPayloadDir(sessionId: string): string {
    return join(this.getPayloadRootPath(sessionId), WidgetArtifactPayloadDirectoryName)
  }

  private removeSessionWorkspaceIfEmptySync(sessionId: string): void {
    try {
      rmdirSync(this.options.resolveArchivePath(sessionId))
    } catch (error) {
      if (['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? ''))
        return
      throw error
    }
  }

  /**
   * save 前归一化；若 preserveRuntimePayloads，
   * 则把磁盘上仍被 hash 引用的 ctx-payload 条目 merge 回 snapshot。
   */
  private async normalizeSnapshotForSave(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): Promise<ChatSessionPayloadSnapshot> {
    const normalized = normalizeSnapshot(snapshot, this.options.compactToolResult)
    if (!options.preserveRuntimePayloads || isEmptySnapshot(normalized)) return normalized

    const existing = await this.loadSessionPayloads(normalized.sessionId)
    return this.options.preserveRuntimePayloads(existing, normalized)
  }

  /** {@link normalizeSnapshotForSave} 同步版。 */
  private normalizeSnapshotForSaveSync(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): ChatSessionPayloadSnapshot {
    const normalized = normalizeSnapshot(snapshot, this.options.compactToolResult)
    if (!options.preserveRuntimePayloads || isEmptySnapshot(normalized)) return normalized

    const existing = this.loadSessionPayloadsSync(normalized.sessionId)
    return this.options.preserveRuntimePayloads(existing, normalized)
  }
  /** 同步枚举当前载荷分区；只有不存在的目录才按空处理。 */
  private listBlobFilesSync(dir: string): string[] {
    try {
      return readdirSync(dir).filter((name) => name.endsWith('.json'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw payloadReadError(dir, error)
    }
  }

  /** 读取已有文件；访问失败不能被当作空文件覆盖。 */
  private async readBlob(path: string): Promise<Nullable<string>> {
    try {
      return await readFile(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw payloadReadError(path, error)
    }
  }

  /** 同步写入采用相同的文件缺失和访问失败判定。 */
  private readBlobSync(path: string): Nullable<string> {
    try {
      return readFileSync(path, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw payloadReadError(path, error)
    }
  }
}
