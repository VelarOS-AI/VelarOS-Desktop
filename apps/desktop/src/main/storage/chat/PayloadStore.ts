import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rm,rmdir } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ChatSessionWidgetArtifactVersion,
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@velaros-ai/core'
import { isArray, isBlank, isEmpty, isNumber,isObject, isPlainObject, isPresent, isString, isTrue, Log, numberOrNull } from '@velaros-ai/core'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros-ai/core/utils/FilePersistence'
import { compactToolResultForDisplay } from '@velaros-ai/core/utils/toolResultSerialization'

import { storagePathService } from '../core/PathService'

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
  payload: ChatSessionWorkspaceToolResultPayload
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
 * ## 写入策略
 * - 按 `blob` 增量写：`JSON` 字符串相同则 `skip`
 * - 删除 `snapshot` 中不再引用的 `blob` 文件
 * - 空 `snapshot` 时 `rm` 整个 `payloads` 目录
 *
 * 主要调用方：{@link ChatService} `persist`/`load`、{@link ContextRetrievalIndexBuilder}、
 * {@link ChatContextPayloadStoreAdapter}、{@link ContextRetrievalIndexFileStore}（指纹）。
 */
class ChatPayloadStore {
  private readonly sessionWriteQueues = new Map<string, Promise<void>>()

  /**
   * 异步保存整包 workspace payload snapshot。
   * @param options.preserveContentAddressedToolResults 见 {@link SaveSessionPayloadOptions}
   */
  public async saveSessionPayloads(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    return this.runSerializedSessionWrite(snapshot.sessionId, () =>
      this.saveSessionPayloadsNow(snapshot, options)
    )
  }

  private async saveSessionPayloadsNow(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const normalized = await this.normalizeSnapshotForSave(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (this.isEmptySnapshot(normalized)) {
      await rm(root, { recursive: true, force: true })
      await this.removeSessionWorkspaceIfEmpty(normalized.sessionId)
      return
    }

    await Promise.all([
      mkdir(this.getUserMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }), { recursive: true }),
      mkdir(this.getAssistantMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }), { recursive: true }),
      mkdir(this.getToolPayloadDir(normalized.sessionId, { ensureSessionDir: true }), { recursive: true }),
      mkdir(this.getWidgetArtifactPayloadDir(normalized.sessionId, { ensureSessionDir: true }), { recursive: true }),
    ])

    await Promise.all([
      this.writeMessageBlobs(
        this.getUserMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.userMessages
      ),
      this.writeMessageBlobs(
        this.getAssistantMessagePayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.assistantMessages
      ),
      this.writeToolBlobs(
        this.getToolPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.toolResults
      ),
      this.writeWidgetArtifactBlobs(
        this.getWidgetArtifactPayloadDir(normalized.sessionId, { ensureSessionDir: true }),
        normalized.widgetArtifacts ?? {}
      ),
    ])
  }

  private async runSerializedSessionWrite<T>(
    sessionId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const key = sessionId.trim()
    const previous = this.sessionWriteQueues.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolvePromise) => {
      release = resolvePromise
    })
    const queued = previous.catch(() => undefined /* arch-guard:silent-catch-ok 串行写队列链：前序 rejection 由其自身 awaiter 上报，此处吞掉仅为保持队列续跑 */).then(() => current)
    this.sessionWriteQueues.set(key, queued)

    await previous.catch(() => undefined /* arch-guard:silent-catch-ok 等待前序任务落定即可，其 rejection 已由自身 awaiter 上报 */)
    try {
      return await fn()
    } finally {
      release()
      if (this.sessionWriteQueues.get(key) === queued) {
        this.sessionWriteQueues.delete(key)
      }
    }
  }

  /** beforeunload 同步保存；逻辑同 {@link saveSessionPayloads}。 */
  public saveSessionPayloadsSync(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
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
   * 加载会话全部 payload blob，组装为 {@link ChatSessionWorkspacePayloadSnapshot}。
   * 空 sessionId 返回空三表结构。
   */
  public async loadSessionPayloads(sessionId: string): Promise<ChatSessionWorkspacePayloadSnapshot> {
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
  ): Promise<Nullable<ChatSessionWorkspaceToolResultPayload>> {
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
  private loadSessionPayloadsSync(sessionId: string): ChatSessionWorkspacePayloadSnapshot {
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
    messages: Record<string, SerializedMessage>
  ): Promise<void> {
    const keys = new Set(Object.keys(messages))
    await Promise.all(
      Object.entries(messages).map(([key, message]) =>
        this.writeJsonBlobIfChanged(this.getBlobPath(dir, key), {
          version: PayloadBlobVersion,
          key,
          message,
        } satisfies StoredMessagePayloadBlob)
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys)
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
    toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
  ): Promise<void> {
    const keys = new Set(Object.keys(toolResults))
    await Promise.all(
      Object.entries(toolResults).map(([key, payload]) =>
        this.writeJsonBlobIfChanged(this.getBlobPath(dir, key), {
          version: PayloadBlobVersion,
          key,
          payload,
        } satisfies StoredToolPayloadBlob)
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys)
  }

  /** {@link writeToolBlobs} 同步版。 */
  private writeToolBlobsSync(
    dir: string,
    toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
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
    artifacts: Record<string, ChatSessionWidgetArtifactVersion>
  ): Promise<void> {
    const keys = new Set(Object.keys(artifacts))
    await Promise.all(
      Object.entries(artifacts).map(([key, artifact]) =>
        this.writeJsonBlobIfChanged(this.getBlobPath(dir, key), {
          version: PayloadBlobVersion,
          key,
          artifact,
        } satisfies StoredWidgetArtifactPayloadBlob)
      )
    )
    await this.deleteUnreferencedBlobs(dir, keys)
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
    return Object.fromEntries(entries.filter((entry): entry is [string, SerializedMessage] => !!entry))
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
  private async loadToolBlobs(
    dir: string
  ): Promise<Record<string, ChatSessionWorkspaceToolResultPayload>> {
    const files = await this.listBlobFiles(dir)
    const entries = await Promise.all(
      files.map(async (file) => {
        const raw = await readFile(join(dir, file), 'utf-8').catch(() => null)
        return raw ? this.normalizeToolBlob(raw) : null
      })
    )
    return Object.fromEntries(
      entries.filter((entry): entry is [string, ChatSessionWorkspaceToolResultPayload] => !!entry)
    )
  }

  /** {@link loadToolBlobs} 同步版。 */
  private loadToolBlobsSync(dir: string): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!existsSync(dir)) return {}
    return Object.fromEntries(
      readdirSyncSafe(dir)
        .map((file) => this.normalizeToolBlob(readFileSync(join(dir, file), 'utf-8')))
        .filter((entry): entry is [string, ChatSessionWorkspaceToolResultPayload] => !!entry)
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
        !parsed.message ||
        !isObject(parsed.message)
      ) return null
      const normalized = this.normalizeSerializedMessages({ [parsed.key]: parsed.message }, expectedRole)
      const message = normalized[parsed.key]
      return message ? [parsed.key, message] : null
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse message payload blob', { error })
      return null
    }
  }

  /** 解析单条 tool blob JSON；必填字段缺失则丢弃。 */
  private normalizeToolBlob(raw: string): Nullable<[string, ChatSessionWorkspaceToolResultPayload]> {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredToolPayloadBlob>
      if (
        parsed.version !== PayloadBlobVersion ||
        !isString(parsed.key) ||
        !parsed.payload ||
        !isObject(parsed.payload)
      ) return null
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
        !parsed.artifact ||
        !isObject(parsed.artifact)
      ) return null

      const artifact = this.normalizeWidgetArtifact(parsed.artifact)
      return artifact ? [parsed.key, artifact] : null
    } catch (error) {
      Log.tag('ChatPayloadStore').warn('failed to parse widget artifact payload blob', { error })
      return null
    }
  }

  /** 删除目录中 snapshot 未引用的 orphan blob（按 sha256(key).json 文件名）。 */
  private async deleteUnreferencedBlobs(dir: string, keys: Set<string>): Promise<void> {
    const referenced = new Set(Array.from(keys, (key) => `${this.hashKey(key)}.json`))
    const files = await this.listBlobFiles(dir)
    await Promise.all(
      files
        .filter((file) => !referenced.has(file))
        .map((file) => rm(join(dir, file), { force: true }))
    )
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
  private async writeJsonBlobIfChanged<T>(path: string, payload: T): Promise<void> {
    const content = JSON.stringify(payload)
    const existing = await readFile(path, 'utf-8').catch(() => null)
    if (existing === content) return
    await writeJsonFileAtomically(path, payload)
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

  private async removeSessionWorkspaceIfEmpty(sessionId: string): Promise<void> {
    await rmdir(storagePathService.getSessionArchivePath(sessionId)).catch(() => undefined /* arch-guard:silent-catch-ok 空会话归档目录不存在或非空时忽略 */)
  }

  private removeSessionWorkspaceIfEmptySync(sessionId: string): void {
    try {
      rmdirSync(storagePathService.getSessionArchivePath(sessionId))
    } catch {
      // arch-guard:silent-catch-ok 非空或已删除的存档区仍可能由其他 store 持有。
    }
  }

  /** 三表均为空时视为 empty snapshot，save 会 rm 整个 payloads 目录。 */
  private isEmptySnapshot(snapshot: ChatSessionWorkspacePayloadSnapshot): boolean {
    return (
      isEmpty(Object.keys(snapshot.userMessages)) &&
      isEmpty(Object.keys(snapshot.assistantMessages)) &&
      isEmpty(Object.keys(snapshot.toolResults)) &&
      isEmpty(Object.keys(snapshot.widgetArtifacts ?? {}))
    )
  }

  /** 空 sessionId 时的默认 snapshot 结构。 */
  private emptySnapshot(sessionId: string): ChatSessionWorkspacePayloadSnapshot {
    return {
      sessionId,
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    }
  }

  /** trim sessionId 并校验三表字段形状。 */
  private normalizeSnapshot(
    snapshot: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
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
  ): Partial<Pick<ChatSessionWorkspacePayloadSnapshot, 'widgetArtifacts'>> {
    return isEmpty(Object.keys(widgetArtifacts)) ? {} : { widgetArtifacts }
  }

  /**
   * save 前归一化；若 preserveContentAddressedToolResults，
   * 则把磁盘上仍被 hash 引用的 ctx-payload 条目 merge 回 snapshot。
   */
  private async normalizeSnapshotForSave(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): Promise<ChatSessionWorkspacePayloadSnapshot> {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) return normalized

    const existing = await this.loadSessionPayloads(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  /** {@link normalizeSnapshotForSave} 同步版。 */
  private normalizeSnapshotForSaveSync(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): ChatSessionWorkspacePayloadSnapshot {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) return normalized

    const existing = this.loadSessionPayloadsSync(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  /**
   * renderer 增量 save 时保留 content-addressed tool blob：
   * existing 键为 ctx-payload 且（hash 仍出现在 next snapshot 中，或仍被 next snapshot
   * 任一 payload 正文引用）。后一条为内核大结果原文 blob 而设——超阈值结果的模型视图是
   * `__contextRef` 折叠信封,信封只携带 ctx-payload 引用而 hash 是原文的,按 hash 过滤会把
   * 原文 GC 掉,让信封上的 recall_context 指引变成死链（召回 found=false）。
   */
  private mergeContentAddressedToolResults(
    existing: ChatSessionWorkspacePayloadSnapshot,
    next: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
    const nextHashes = new Set(
      Object.values(next.toolResults).map((payload) =>
        payload.hash ?? this.hashSerializedToolResult(payload.serializedResult)
      )
    )
    const referencedKeys = this.collectReferencedContextPayloadKeys(next)
    const preserved = Object.fromEntries(
      Object.entries(existing.toolResults).filter(([key, payload]) =>
        this.isContentAddressedToolPayload(key, payload) &&
        (nextHashes.has(payload.hash ?? this.hashSerializedToolResult(payload.serializedResult)) ||
          referencedKeys.has(key))
      )
    )

    return isEmpty(Object.keys(preserved))
      ? next
      : {
          ...next,
          toolResults: {
            ...preserved,
            ...next.toolResults,
          },
        }
  }

  /** 扫描 snapshot 各 payload 正文里仍被引用的 ctx-payload 键（折叠信封的 ref/payloadRef）。 */
  private collectReferencedContextPayloadKeys(
    snapshot: ChatSessionWorkspacePayloadSnapshot
  ): Set<string> {
    const referenced = new Set<string>()
    const pattern = /ctx-payload:[A-Za-z0-9%._-]+:[A-Za-z0-9]+/g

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
    payload: ChatSessionWorkspaceToolResultPayload
  ): boolean {
    return key.startsWith('ctx-payload:') || isTrue(payload.payloadRef?.startsWith('ctx-payload:'))
  }

  /** serializedResult 内容的 SHA256，与 ContextPayloadStore hash 对齐。 */
  private hashSerializedToolResult(serializedResult: string): string {
    return createHash('sha256').update(serializedResult).digest('hex')
  }

  /** 过滤非法 SerializedMessage 条目，强制 role 与目录一致。 */
  private normalizeSerializedMessages(
    messages: Record<string, SerializedMessage> | undefined,
    expectedRole: SerializedMessage['role']
  ): Record<string, SerializedMessage> {
    if (!messages || !isObject(messages)) return {}

    return Object.fromEntries(
      Object.entries(messages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          !!message &&
          isObject(message) &&
          message.role === expectedRole &&
          isArray(message.textBlocks) &&
          isArray(message.toolCalls)
      )
    )
  }

  /** 批量 normalize toolResults Record。 */
  private normalizeToolResults(
    toolResults: Record<string, any> | undefined
  ): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!toolResults || !isObject(toolResults)) return {}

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
    artifacts: Record<string, any> | undefined
  ): Record<string, ChatSessionWidgetArtifactVersion> {
    if (!artifacts || !isObject(artifacts)) return {}

    return Object.fromEntries(
      Object.entries(artifacts).flatMap(([key, artifact]) => {
        if (!key.trim()) return []

        const normalizedArtifact = this.normalizeWidgetArtifact(artifact)
        return normalizedArtifact ? [[key, normalizedArtifact] as const] : []
      })
    )
  }

  /** 单条 tool payload 校验：serializedResult + displayResult 必填，可选 hash/payloadRef。 */
  private normalizeToolResultPayload(
    payload: any
  ): Nullable<ChatSessionWorkspaceToolResultPayload> {
    if (!isPlainObject(payload)) return null

    const serializedResult = payload.serializedResult
    const displayResult = payload.displayResult
    if (
      !isString(serializedResult) ||
      isBlank(serializedResult) ||
      Object.is(displayResult, undefined)
    ) return null

    const normalized: ChatSessionWorkspaceToolResultPayload = {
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

    return normalized
  }

  /** 单条 widget artifact 版本校验：源码和编译 HTML 均必须可用。 */
  private normalizeWidgetArtifact(payload: any): Nullable<ChatSessionWidgetArtifactVersion> {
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
    ) return null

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

export {
  AssistantMessagePayloadDirectoryName,
  ChatPayloadStore,
  PayloadRootDirectoryName,
  ToolPayloadDirectoryName,
  UserMessagePayloadDirectoryName,
}
