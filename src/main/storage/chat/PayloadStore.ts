import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { compactToolResultForDisplay } from '@velaros-ai/agent'
import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  ChatSessionWidgetArtifactVersion,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBlank,
  isEmpty,
  isNumber,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
  Log,
  numberOrNull,
} from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import { storagePathService } from '../core/PathService'
import { SnapshotWriteQueue, type SnapshotWriteBatch } from '../core/SnapshotWriteQueue'

/** 隐藏系统工作区下 payload 根目录名。 */
const PayloadRootDirectoryName = 'payloads'
/** user 侧 serialized message blob 子目录。 */
const UserMessagePayloadDirectoryName = 'messages/user'
/** assistant 侧 serialized message blob 子目录。 */
const AssistantMessagePayloadDirectoryName = 'messages/assistant'
/** 工具结果 blob 子目录（含 toolCallId 与 ctx-payload: 键）。 */
const ToolPayloadDirectoryName = 'tools'
/** Widget artifact 版本 blob 子目录。 */
const WidgetArtifactPayloadDirectoryName = 'artifacts/widgets'
/** 单个 blob JSON 文件的 schema 版本。 */
const PayloadBlobVersion = 1
/**
 * 超大 user 正文 blob 的键前缀（`@velaros-ai/agent` 的 `createContextUserTextRef` 产出）。
 * 与工具结果的 `ctx-payload:` 同表落盘，但生命周期规则不同——见
 * {@link ChatPayloadStore.mergeContentAddressedToolResults}。
 */
const ContextUserTextPayloadRefPrefix = 'ctx-user-payload:'
const SessionRuntimeArchiveToolNames = new Set([
  '__file_snapshot__',
  '__file_rename__',
  '__file_observation__',
  '__tool_attempt_input__',
  '__tool_attempt_outcome__',
  '__tool_attempt_claim__',
  '__project_edit_target__',
  '__project_file_reference__',
  '__project_change__',
  '__project_list-page__',
])

/** user/assistant serialized message 磁盘格式。 */
interface StoredMessagePayloadBlob {
  version: typeof PayloadBlobVersion
  /** 与 snapshot 中 Record 键一致（通常为 messageId）。 */
  key: string
  message: SerializedMessage
}

/** 工具结果 blob 磁盘格式。 */
interface StoredToolPayloadBlob {
  version: typeof PayloadBlobVersion
  key: string
  payload: ChatSessionToolResultPayload
}

/** Widget artifact 版本磁盘格式。 */
interface StoredWidgetArtifactPayloadBlob {
  version: typeof PayloadBlobVersion
  key: string
  artifact: ChatSessionWidgetArtifactVersion
}

/** saveSessionPayloads 可选行为。 */
interface SaveSessionPayloadOptions {
  /**
   * true 时合并磁盘上已有的 ctx-payload: 条目（hash 仍被新 snapshot 引用），
   * 避免 renderer 增量保存时丢掉内容寻址 dedupe 结果。
   */
  preserveContentAddressedToolResults?: boolean
}

/**
 * 会话 **`workspace payload`** 磁盘存储（`schema v3` `blob` 布局）。
 *
 * ## 与 `ChatStateStore` 的分工
 * | `Store` | 存什么 |
 * |-------|--------|
 * | `ChatStateStore` | 可见 `messages`、`session` 元数据、`contextView` |
 * | `ChatPayloadStore` | 超大/可重放 `payload`：`serialized messages`、`tool serializedResult` |
 *
 * ## 目录布局
 * ```
 * payloads/
 *   messages/user/{sha256(key)}.json
 *   messages/assistant/{sha256(key)}.json
 *   tools/{sha256(key)}.json
 * ```
 *
 * ## 寻址：文件名 = `sha256(Record 键)`，**不是**内容哈希
 * 键可能是 `messageId`、`toolCallId`，也可能是 `ctx-payload:<sessionId>:<contentHash>`。
 * 之所以对键取摘要而不是直接当文件名：键里含 `:` 与任意用户可控字符，直接落盘会撞平台非法字符与
 * 大小写不敏感文件系统。**代价是文件名不可逆**——所以 GC 只能「由键集正算文件名再做差集」
 * （{@link deleteUnreferencedBlobs}），不能反查某文件属于谁。改哈希算法 = 全量 blob 变孤儿。
 *
 * ## GC：`snapshot` 是唯一真相，未被引用即删
 * 每次 `save` 都用「本次 snapshot 的键集」为准清目录。因此**任何只在内存里存在、没进 snapshot 的
 * blob 都会在下一次 save 被删掉**——这正是 {@link mergeContentAddressedToolResults} 存在的原因：
 * renderer 增量保存只带可见 transcript 引用的那些键，内核折叠信封指向的**原文 blob** 不在其中，
 * 不做 merge 就会被 GC 掉，`context:recall` 立刻变死链。两条保命线（hash 仍被引用 / 正文里仍出现
 * `ctx-payload:` 串）都是为这个场景加的，删任一条都会复活「召回 found=false」。
 *
 * ## 异步 / 同步双路
 * 每个写读方法都有 `*Sync` 孪生体，只为 `beforeunload`（Electron 退出不 await promise）。
 * 两路必须保持语义一致：**改了异步版就得改同步版**，否则退出时落盘的形状会与运行时不同。
 *
 * 主要调用方：{@link ChatService} `persist`/`load`、{@link ContextRetrievalIndexBuilder}、
 * {@link ChatContextPayloadStoreAdapter}、{@link ContextRetrievalIndexFileStore}（指纹）。
 */
class ChatPayloadStore {
  private readonly sessionWrites = new SnapshotWriteQueue()

  /** 删除前封闭该会话的快照和读改写，排空暂存；之后的工具结果不能复活成员目录。 */
  public closeSessionWrites(sessionId: string): Promise<void> {
    return this.sessionWrites.close(sessionId.trim())
  }

  /**
   * 异步保存整包 workspace payload snapshot。
   * @param options.preserveContentAddressedToolResults 见 {@link SaveSessionPayloadOptions}
   */
  public async saveSessionPayloads(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    await this.sessionWrites.run(snapshot.sessionId.trim(), (batch) =>
      this.saveSessionPayloadsNow(snapshot, batch, options)
    )
  }

  private async saveSessionPayloadsNow(
    snapshot: ChatSessionPayloadSnapshot,
    batch: SnapshotWriteBatch,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const normalized = await this.normalizeSnapshotForSave(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (this.isEmptySnapshot(normalized)) {
      batch.remove(root, true)
      batch.afterCommit(() => this.removeSessionWorkspaceIfEmptySync(normalized.sessionId))
      return
    }

    await batch.prepareAll([
      mkdir(this.getUserMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }), {
        recursive: true,
      }),
      mkdir(this.getAssistantMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }), {
        recursive: true,
      }),
      mkdir(this.getToolPayloadDir(normalized.sessionId, { ensureSessionDir: true }), {
        recursive: true,
      }),
      mkdir(this.getWidgetArtifactPayloadDir(normalized.sessionId, { ensureSessionDir: true }), {
        recursive: true,
      }),
    ])

    await batch.prepareAll([
      this.writeMessageBlobs(
        this.getUserMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.userMessages,
        batch
      ),
      this.writeMessageBlobs(
        this.getAssistantMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.assistantMessages,
        batch
      ),
      this.writeToolBlobs(
        this.getToolPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.toolResults,
        batch
      ),
      this.writeWidgetArtifactBlobs(
        this.getWidgetArtifactPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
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

    if (this.isEmptySnapshot(normalized)) {
      rmSync(root, { recursive: true, force: true })
      this.removeSessionWorkspaceIfEmptySync(normalized.sessionId)
      return
    }

    this.writeMessageBlobsSync(
      this.getUserMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
      normalized.userMessages
    )
    this.writeMessageBlobsSync(
      this.getAssistantMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
      normalized.assistantMessages
    )
    this.writeToolBlobsSync(
      this.getToolPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
      normalized.toolResults
    )
    this.writeWidgetArtifactBlobsSync(
      this.getWidgetArtifactPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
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
    if (!normalizedSessionId) return this.emptySnapshot(normalizedSessionId)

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
      ...this.optionalWidgetArtifacts(widgetArtifacts),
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

    const raw = await readFile(
      this.getBlobPath(this.getToolPayloadDir(normalizedSessionId), normalizedKey),
      'utf-8'
    ).catch(() => null)
    if (!raw) return null

    const entry = this.normalizeToolBlob(raw)
    if (!entry) return null

    const [storedKey, payload] = entry
    return storedKey === normalizedKey ? payload : null
  }

  /** 同步加载 payload snapshot，供 beforeunload 与 normalizeSnapshotForSaveSync 使用。 */
  private loadSessionPayloadsSync(sessionId: string): ChatSessionPayloadSnapshot {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) return this.emptySnapshot(normalizedSessionId)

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
      ...this.optionalWidgetArtifacts(widgetArtifacts),
    }
  }

  /** 异步写入 user/assistant message blob 集合并清理 orphan 文件。 */
  private async writeMessageBlobs(
    dir: string,
    messages: Record<string, SerializedMessage>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const keys = new Set(Object.keys(messages))
    await batch.prepareAll(
      Object.entries(messages).map(([key, message]) =>
        this.writeJsonBlobIfChanged(
          this.getBlobPath(dir, key),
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
      this.writeJsonBlobIfChangedSync(this.getBlobPath(dir, key), {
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
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const keys = new Set(Object.keys(toolResults))
    await batch.prepareAll(
      Object.entries(toolResults).map(([key, payload]) =>
        this.writeJsonBlobIfChanged(
          this.getBlobPath(dir, key),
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
      this.writeJsonBlobIfChangedSync(this.getBlobPath(dir, key), {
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
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const keys = new Set(Object.keys(artifacts))
    await batch.prepareAll(
      Object.entries(artifacts).map(([key, artifact]) =>
        this.writeJsonBlobIfChanged(
          this.getBlobPath(dir, key),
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
      this.writeJsonBlobIfChangedSync(this.getBlobPath(dir, key), {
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
        const raw = await readFile(join(dir, file), 'utf-8').catch(() => null)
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
    if (!existsSync(dir)) return {}
    return Object.fromEntries(
      readdirSyncSafe(dir)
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
        const raw = await readFile(join(dir, file), 'utf-8').catch(() => null)
        return raw ? this.normalizeToolBlob(raw) : null
      })
    )
    return Object.fromEntries(
      entries.filter((entry): entry is [string, ChatSessionToolResultPayload] => !!entry)
    )
  }

  /** {@link loadToolBlobs} 同步版。 */
  private loadToolBlobsSync(dir: string): Record<string, ChatSessionToolResultPayload> {
    if (!existsSync(dir)) return {}
    return Object.fromEntries(
      readdirSyncSafe(dir)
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
        const raw = await readFile(join(dir, file), 'utf-8').catch(() => null)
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
    if (!existsSync(dir)) return {}
    return Object.fromEntries(
      readdirSyncSafe(dir)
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
      const parsed = JSON.parse(raw) as Partial<StoredMessagePayloadBlob>
      if (
        parsed.version !== PayloadBlobVersion ||
        !isString(parsed.key) ||
        !isPlainObject(parsed.message)
      )
        return null
      const normalized = this.normalizeSerializedMessages(
        { [parsed.key]: parsed.message },
        expectedRole
      )
      const message = normalized[parsed.key]
      return message ? [parsed.key, message] : null
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse message payload blob', { error })
      return null
    }
  }

  /** 解析单条 tool blob JSON；必填字段缺失则丢弃。 */
  private normalizeToolBlob(raw: string): Nullable<[string, ChatSessionToolResultPayload]> {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredToolPayloadBlob>
      if (
        parsed.version !== PayloadBlobVersion ||
        !isString(parsed.key) ||
        !isPlainObject(parsed.payload)
      )
        return null
      const payload = this.normalizeToolResultPayload(parsed.payload)
      return payload ? [parsed.key, payload] : null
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
      const parsed = JSON.parse(raw) as Partial<StoredWidgetArtifactPayloadBlob>
      if (
        parsed.version !== PayloadBlobVersion ||
        !isString(parsed.key) ||
        !isPlainObject(parsed.artifact)
      )
        return null

      const artifact = this.normalizeWidgetArtifact(parsed.artifact)
      return artifact ? [parsed.key, artifact] : null
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse widget artifact payload blob', { error })
      return null
    }
  }

  /** 删除目录中 snapshot 未引用的 orphan blob（按 sha256(key).json 文件名）。 */
  private async deleteUnreferencedBlobs(
    dir: string,
    keys: Set<string>,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const referenced = new Set(Array.from(keys, (key) => `${this.hashKey(key)}.json`))
    const files = await this.listBlobFiles(dir)
    for (const file of files) {
      if (!referenced.has(file)) batch.remove(join(dir, file))
    }
  }

  /** {@link deleteUnreferencedBlobs} 同步版。 */
  private deleteUnreferencedBlobsSync(dir: string, keys: Set<string>): void {
    if (!existsSync(dir)) return
    const referenced = new Set(Array.from(keys, (key) => `${this.hashKey(key)}.json`))
    for (const file of readdirSyncSafe(dir)) {
      if (!referenced.has(file)) {
        rmSync(join(dir, file), { force: true })
      }
    }
  }

  /** 列出目录下 `.json` blob 文件名。 */
  private async listBlobFiles(dir: string): Promise<string[]> {
    return (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'))
  }

  /** 内容未变则 skip 写盘，避免无意义 mtime 更新。 */
  private async writeJsonBlobIfChanged<T>(
    path: string,
    payload: T,
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const content = JSON.stringify(payload)
    const existing = await readFile(path, 'utf-8').catch(() => null)
    if (existing === content) return
    await batch.stageJson(path, payload)
  }

  /** {@link writeJsonBlobIfChanged} 同步版。 */
  private writeJsonBlobIfChangedSync<T>(path: string, payload: T): void {
    const content = JSON.stringify(payload)
    if (existsSync(path) && readFileSync(path, 'utf-8') === content) return
    writeJsonFileAtomicallySync(path, payload)
  }

  /** blob 文件路径：dir + sha256(key).json。 */
  private getBlobPath(dir: string, key: string): string {
    return join(dir, `${this.hashKey(key)}.json`)
  }

  /** Record 键（messageId / toolCallId / ctx-payload ref）→ 文件名 stem。 */
  private hashKey(key: string): string {
    return createHash('sha256').update(key).digest('hex')
  }

  /** 成员 archive/ 存档区下 payloads/ 根路径。 */
  private getPayloadRootPath(
    sessionId: string,
    options: { ensureSessionDir?: boolean } = {}
  ): string {
    const sessionRoot = options.ensureSessionDir
      ? storagePathService.getSessionArchiveDir(sessionId)
      : storagePathService.getSessionArchivePath(sessionId)
    return join(sessionRoot, PayloadRootDirectoryName)
  }

  private getUserMessagePayloadDir(
    sessionId: string,
    options: { ensureSessionDir?: boolean } = {}
  ): string {
    return join(this.getPayloadRootPath(sessionId, options), UserMessagePayloadDirectoryName)
  }

  private getAssistantMessagePayloadDir(
    sessionId: string,
    options: { ensureSessionDir?: boolean } = {}
  ): string {
    return join(this.getPayloadRootPath(sessionId, options), AssistantMessagePayloadDirectoryName)
  }

  private getToolPayloadDir(
    sessionId: string,
    options: { ensureSessionDir?: boolean } = {}
  ): string {
    return join(this.getPayloadRootPath(sessionId, options), ToolPayloadDirectoryName)
  }

  private getWidgetArtifactPayloadDir(
    sessionId: string,
    options: { ensureSessionDir?: boolean } = {}
  ): string {
    return join(this.getPayloadRootPath(sessionId, options), WidgetArtifactPayloadDirectoryName)
  }

  private removeSessionWorkspaceIfEmptySync(sessionId: string): void {
    try {
      rmdirSync(storagePathService.getSessionArchivePath(sessionId))
    } catch {
      // arch-guard:silent-catch-ok 非空或已删除的存档区仍可能由其他 store 持有。
    }
  }

  /** 三表均为空时视为 empty snapshot，save 会 rm 整个 payloads 目录。 */
  private isEmptySnapshot(snapshot: ChatSessionPayloadSnapshot): boolean {
    return (
      isEmpty(Object.keys(snapshot.userMessages)) &&
      isEmpty(Object.keys(snapshot.assistantMessages)) &&
      isEmpty(Object.keys(snapshot.toolResults)) &&
      isEmpty(Object.keys(snapshot.widgetArtifacts ?? {}))
    )
  }

  /** 空 sessionId 时的默认 snapshot 结构。 */
  private emptySnapshot(sessionId: string): ChatSessionPayloadSnapshot {
    return {
      sessionId,
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    }
  }

  /** trim sessionId 并校验三表字段形状。 */
  private normalizeSnapshot(snapshot: ChatSessionPayloadSnapshot): ChatSessionPayloadSnapshot {
    const widgetArtifacts = this.normalizeWidgetArtifacts(snapshot.widgetArtifacts)
    return {
      sessionId: snapshot.sessionId.trim(),
      userMessages: this.normalizeSerializedMessages(snapshot.userMessages, 'user'),
      assistantMessages: this.normalizeSerializedMessages(snapshot.assistantMessages, 'assistant'),
      toolResults: this.normalizeToolResults(snapshot.toolResults),
      ...this.optionalWidgetArtifacts(widgetArtifacts),
    }
  }

  private optionalWidgetArtifacts(
    widgetArtifacts: Record<string, ChatSessionWidgetArtifactVersion>
  ): Partial<Pick<ChatSessionPayloadSnapshot, 'widgetArtifacts'>> {
    return isEmpty(Object.keys(widgetArtifacts)) ? {} : { widgetArtifacts }
  }

  /**
   * save 前归一化；若 preserveContentAddressedToolResults，
   * 则把磁盘上仍被 hash 引用的 ctx-payload 条目 merge 回 snapshot。
   */
  private async normalizeSnapshotForSave(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): Promise<ChatSessionPayloadSnapshot> {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) return normalized

    const existing = await this.loadSessionPayloads(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  /** {@link normalizeSnapshotForSave} 同步版。 */
  private normalizeSnapshotForSaveSync(
    snapshot: ChatSessionPayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): ChatSessionPayloadSnapshot {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) return normalized

    const existing = this.loadSessionPayloadsSync(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  /**
   * renderer 增量 save 时保留 content-addressed blob：
   * existing 键为 ctx-payload 且（hash 仍出现在 next snapshot 中，或仍被 next snapshot
   * 任一 payload 正文引用）。后一条为内核大结果原文 blob 而设——超阈值结果的模型视图是
   * `__contextRef` 折叠信封,信封只携带 ctx-payload 引用而 hash 是原文的,按 hash 过滤会把
   * 原文 GC 掉,让信封上的 context:recall 指引变成死链（召回 found=false）。
   *
   * **`ctx-user-payload:`（超大 user 正文）在增量保存里保留**，两表都保：这类 blob 的键
   * renderer 结构上永远不会送上来（它只带可见 transcript 引用的 messageId/toolCallId），
   * hash 也对不上任何工具结果——两条保命线都不命中，于是每次增量保存都把它删掉，
   * 下一次请求编译再重新 hash、重新落盘、再被删（写放大 + 引用即死链，审计 U32）。
   * 保留的增长上界是"本会话里不同的超长 user 正文条数"，删错的代价却是用户原文永久丢失。
   *
   * **但"保留"只对增量保存成立，对显式清空不成立**（审计 R4）：renderer 送上来一份空快照
   * （用户清空会话 / 删光内容）时无条件把 user blob 塞回去，merge 结果恒非空，
   * {@link saveSessionPayloadsNow} 的 `isEmptySnapshot → rm(root)` 分支就再也走不到——
   * payload 根目录不再被清理，用户长文 blob 也随会话生命周期永久驻留磁盘。所以顶部先判空：
   * 空快照原样返回，清空就该清空。
   */
  private mergeContentAddressedToolResults(
    existing: ChatSessionPayloadSnapshot,
    next: ChatSessionPayloadSnapshot
  ): ChatSessionPayloadSnapshot {
    if (this.isEmptySnapshot(next)) return next

    const nextHashes = new Set(
      Object.values(next.toolResults).map(
        (payload) => payload.hash ?? this.hashSerializedToolResult(payload.serializedResult)
      )
    )
    // 输入副本与原调用同生命周期，失败的调用也一样保留。
    const referencedToolInputs = new Set(
      [
        ...Object.keys(next.toolResults),
        ...Object.values(next.toolResults).flatMap((payload) =>
          payload.toolCallId ? [payload.toolCallId] : []
        ),
        ...Object.values(next.assistantMessages).flatMap((message) =>
          message.toolCalls.map((call) => call.toolCallId)
        ),
      ].map((toolCallId) => `input:${toolCallId}`)
    )
    const referencedKeys = this.collectReferencedContextPayloadKeys(next)
    const preserved = Object.fromEntries(
      Object.entries(existing.toolResults).filter(
        ([key, payload]) =>
          !!payload.handoff ||
          this.isUserTextContentAddressedPayload(key, payload) ||
          // 运行时档案随会话保留；renderer 的可见转录不携带这些内部引用。
          (SessionRuntimeArchiveToolNames.has(payload.toolName ?? '') &&
            this.isContentAddressedToolPayload(key, payload)) ||
          (this.isContentAddressedToolPayload(key, payload) &&
            (nextHashes.has(
              payload.hash ?? this.hashSerializedToolResult(payload.serializedResult)
            ) ||
              referencedKeys.has(key) ||
              (payload.toolCallId && referencedToolInputs.has(payload.toolCallId))))
      )
    )
    const preservedUserMessages = Object.fromEntries(
      Object.entries(existing.userMessages).filter(([key]) =>
        key.startsWith(ContextUserTextPayloadRefPrefix)
      )
    )

    if (isEmpty(Object.keys(preserved)) && isEmpty(Object.keys(preservedUserMessages))) return next

    return {
      ...next,
      userMessages: { ...preservedUserMessages, ...next.userMessages },
      toolResults: { ...preserved, ...next.toolResults },
    }
  }

  /** 扫描 snapshot 各 payload 正文里仍被引用的内容寻址键（折叠信封的 ref/payloadRef）。 */
  private collectReferencedContextPayloadKeys(snapshot: ChatSessionPayloadSnapshot): Set<string> {
    const referenced = new Set<string>()
    // 两种前缀都要匹配:'ctx-user-payload:' 里 'ctx-' 后面接的是 'user-',窄正则扫不到它。
    const pattern = /ctx-(?:user-)?payload:[A-Za-z0-9%._-]+:[A-Za-z0-9]+/g

    for (const payload of Object.values(snapshot.toolResults)) {
      const haystacks = [payload.serializedResult]
      if (isPresent(payload.displayResult)) {
        try {
          haystacks.push(JSON.stringify(payload.displayResult))
        } catch {
          // arch-guard:silent-catch-ok displayResult 不可序列化时跳过——引用扫描是尽力而为的保底。
        }
      }
      for (const haystack of haystacks) {
        if (!isString(haystack)) continue
        for (const match of haystack.match(pattern) ?? []) referenced.add(match)
      }
    }

    return referenced
  }

  /** 判断 tool blob 是否为 Context OS 内容寻址条目（键或 payloadRef 以 ctx-payload: 开头）。 */
  private isContentAddressedToolPayload(
    key: string,
    payload: ChatSessionToolResultPayload
  ): boolean {
    return key.startsWith('ctx-payload:') || isTrue(payload.payloadRef?.startsWith('ctx-payload:'))
  }

  /** 判断 blob 是否为超大 user 正文的内容寻址条目（`ctx-user-payload:` 键或 payloadRef）。 */
  private isUserTextContentAddressedPayload(
    key: string,
    payload: ChatSessionToolResultPayload
  ): boolean {
    return (
      key.startsWith(ContextUserTextPayloadRefPrefix) ||
      isTrue(payload.payloadRef?.startsWith(ContextUserTextPayloadRefPrefix))
    )
  }

  /** serializedResult 内容的 SHA256，与 ContextPayloadStore hash 对齐。 */
  private hashSerializedToolResult(serializedResult: string): string {
    return createHash('sha256').update(serializedResult).digest('hex')
  }

  /** 过滤非法 SerializedMessage 条目，强制 role 与目录一致。 */
  private normalizeSerializedMessages(
    messages: LooseOptional<Record<string, SerializedMessage>>,
    expectedRole: SerializedMessage['role']
  ): Record<string, SerializedMessage> {
    if (!isPlainObject(messages)) return {}

    return Object.fromEntries(
      Object.entries(messages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          isPlainObject(message) &&
          message.role === expectedRole &&
          isArray(message.textBlocks) &&
          isArray(message.toolCalls)
      )
    )
  }

  /** 批量 normalize toolResults Record。 */
  private normalizeToolResults(
    toolResults: LooseOptional<Record<string, unknown>>
  ): Record<string, ChatSessionToolResultPayload> {
    if (!isPlainObject(toolResults)) return {}

    return Object.fromEntries(
      Object.entries(toolResults).flatMap(([toolCallId, payload]) => {
        if (!toolCallId.trim()) return []

        const normalizedPayload = this.normalizeToolResultPayload(payload)
        return normalizedPayload ? [[toolCallId, normalizedPayload] as const] : []
      })
    )
  }

  /** 批量 normalize widget artifact 版本 Record。 */
  private normalizeWidgetArtifacts(
    artifacts: LooseOptional<Record<string, unknown>>
  ): Record<string, ChatSessionWidgetArtifactVersion> {
    if (!isPlainObject(artifacts)) return {}

    return Object.fromEntries(
      Object.entries(artifacts).flatMap(([key, artifact]) => {
        if (!key.trim()) return []

        const normalizedArtifact = this.normalizeWidgetArtifact(artifact)
        return normalizedArtifact ? [[key, normalizedArtifact] as const] : []
      })
    )
  }

  /** 单条 tool payload 校验：serializedResult + displayResult 必填，可选 hash/payloadRef。 */
  private normalizeToolResultPayload(payload: unknown): Nullable<ChatSessionToolResultPayload> {
    if (!isPlainObject(payload)) return null

    const serializedResult = payload.serializedResult
    const displayResult = payload.displayResult
    if (
      !isString(serializedResult) ||
      isBlank(serializedResult) ||
      Object.is(displayResult, undefined)
    )
      return null

    const normalized: ChatSessionToolResultPayload = {
      serializedResult,
      displayResult: compactToolResultForDisplay(displayResult),
    }
    const toolCallId = this.optionalTrimmedString(payload.toolCallId)
    const toolName = this.optionalTrimmedString(payload.toolName)
    const payloadRef = this.optionalTrimmedString(payload.payloadRef)
    const hash = this.optionalTrimmedString(payload.hash)

    if (toolCallId) normalized.toolCallId = toolCallId
    if (toolName) normalized.toolName = toolName
    if (payloadRef) normalized.payloadRef = payloadRef
    if (hash) normalized.hash = hash
    if (isPlainObject(payload.handoff)) {
      const sourceSessionId = this.optionalTrimmedString(payload.handoff.sourceSessionId)
      const sourceRef = this.optionalTrimmedString(payload.handoff.sourceRef)
      if (sourceSessionId && sourceRef) {
        normalized.handoff = { sourceSessionId, sourceRef }
        if (Array.isArray(payload.handoff.sourceRefs)) {
          normalized.handoff.sourceRefs = payload.handoff.sourceRefs.filter(
            (ref): ref is string => typeof ref === 'string' && ref.length > 0
          )
        }
      }
    }

    return normalized
  }

  /** 单条 widget artifact 版本校验：源码和编译 HTML 均必须可用。 */
  private normalizeWidgetArtifact(payload: unknown): Nullable<ChatSessionWidgetArtifactVersion> {
    if (!isPlainObject(payload)) return null

    const artifactId = this.optionalTrimmedString(payload.artifactId)
    const versionId = this.optionalTrimmedString(payload.versionId)
    const title = this.optionalTrimmedString(payload.title)
    const htmlSource = isString(payload.htmlSource) ? payload.htmlSource : ''
    const compiledHtml = isString(payload.compiledHtml) ? payload.compiledHtml : ''
    const sessionId = this.optionalTrimmedString(payload.sessionId)
    const createdFromMessageId = this.optionalTrimmedString(payload.createdFromMessageId)
    const createdFromToolCallId = this.optionalTrimmedString(payload.createdFromToolCallId)
    const createdAt = numberOrNull(payload.createdAt)

    if (
      !artifactId ||
      !versionId ||
      !title ||
      isBlank(htmlSource) ||
      isBlank(compiledHtml) ||
      !sessionId ||
      !createdFromMessageId ||
      !createdFromToolCallId ||
      !isNumber(createdAt)
    )
      return null

    const normalized: ChatSessionWidgetArtifactVersion = {
      artifactId,
      versionId,
      title,
      htmlSource,
      compiledHtml,
      sessionId,
      createdFromMessageId,
      createdFromToolCallId,
      createdAt,
    }

    return normalized
  }

  /** 非空 trim 字符串，否则 undefined。 */
  private optionalTrimmedString(value: unknown): string | undefined {
    return isString(value) && !isBlank(value) ? value.trim() : undefined
  }
}

function readdirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.json'))
  } catch (error) {
    Log.tag('ChatPayloadStore').warn('failed to read payload blob directory', { dir, error })
    return []
  }
}

export { ChatPayloadStore, PayloadRootDirectoryName }
