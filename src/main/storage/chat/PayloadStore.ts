import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@velaros/core'
import { WorkspaceInternalEntryNames } from '@velaros/core/constants/workspaceVisibility'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'
import { compactToolResultForDisplay } from '@velaros/core/utils/toolResultSerialization'

import { storagePathService } from '../core/PathService'

interface StoredChatPayloadFile {
  version: 2
  savedAt: number
  userMessages: Record<string, SerializedMessage>
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
}

interface SaveSessionPayloadOptions {
  preserveContentAddressedToolResults?: boolean
}

const WorkspacePayloadFileName = WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS

/**
 * 会话工作区载荷持久化。
 *
 * 保存某个会话下用户、助手消息内容以及工具结果的“大对象”。
 * 这些数据被故意从聊天状态存储里抽出来单独存储，目的是把高频更新
 * 与整体会话元数据分离，减小每次写盘体积。文件格式版本为 2，整张表全量覆盖写入；
 * 三类映射全空时直接删除文件，避免遗留空对象文件。
 *
 * 数据格式约束：
 *  - 用户消息：键为消息标识，值必须是用户角色。
 *  - 助手消息：键为消息标识，值必须是助手角色。
 *  - 工具结果：键为工具调用标识，值必须含序列化结果字符串和展示结果字段；
 *    其中展示结果会再经压缩，便于回放时控制内存。
 *
 * 与聊天状态存储的协作：状态机和列表使用聊天状态存储；当某条消息或工具
 * 卡片需要展开完整内容时再从这里加载，并按需触发载荷加载通道。
 */
class ChatPayloadStore {
  /**
   * 全量覆盖写入：所有 payload 为空时改为删除文件。
   *
   * 采用 `tmp + rename` 原子写入：避免在写入过程中崩溃留下半写文件污染回放。
   */
  public async saveSessionPayloads(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const normalized = await this.normalizeSnapshotForSave(snapshot, options)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      Object.keys(normalized.userMessages).isEmpty &&
      Object.keys(normalized.assistantMessages).isEmpty &&
      Object.keys(normalized.toolResults).isEmpty
    ) {
      if (!existsSync(filePath)) {
        return
      }

      await rm(filePath, { force: true })
      return
    }

    if (await this.hasUnchangedPayloadContent(filePath, normalized)) {
      return
    }

    await writeJsonFileAtomically(filePath, this.buildStoredPayload(normalized))
  }

  /** 同步写入，仅在 beforeunload / sendSync 通道中使用，确保关闭前数据落盘；同样走 tmp + rename。 */
  public saveSessionPayloadsSync(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): void {
    const normalized = this.normalizeSnapshotForSaveSync(snapshot, options)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      Object.keys(normalized.userMessages).isEmpty &&
      Object.keys(normalized.assistantMessages).isEmpty &&
      Object.keys(normalized.toolResults).isEmpty
    ) {
      if (!existsSync(filePath)) {
        return
      }

      rmSync(filePath, { force: true })
      return
    }

    if (this.hasUnchangedPayloadContentSync(filePath, normalized)) {
      return
    }

    writeJsonFileAtomicallySync(filePath, this.buildStoredPayload(normalized))
  }

  /**
   * 读取并校验某个 session 的 payload 快照。
   *
   * 任何异常（文件缺失、JSON 损坏、版本不匹配）都返回空快照，让上层走“无缓存”路径
   * 而不是把错误冒泡到 renderer。这样即便磁盘文件被外部清理，UI 也能继续工作。
   */
  public async loadSessionPayloads(sessionId: string): Promise<ChatSessionWorkspacePayloadSnapshot> {
    const normalizedSessionId = sessionId.trim()
    const filePath = this.getPayloadFilePath(normalizedSessionId)

    if (!normalizedSessionId || !existsSync(filePath)) {
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }

    try {
      const raw = await readFile(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredChatPayloadFile>

      if (parsed.version !== 2) {
        return {
          sessionId: normalizedSessionId,
          userMessages: {},
          assistantMessages: {},
          toolResults: {},
        }
      }

      return {
        sessionId: normalizedSessionId,
        userMessages: this.normalizeUserMessages(parsed.userMessages),
        assistantMessages: this.normalizeSerializedMessages(parsed.assistantMessages, 'assistant'),
        toolResults: this.normalizeToolResults(parsed.toolResults),
      }
    } catch (error) {
      Log.tag('ChatPayloadStore').error(
        'failed to load workspace payload',
        { error, sessionId: normalizedSessionId }
      )
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }
  }

  private loadSessionPayloadsSync(sessionId: string): ChatSessionWorkspacePayloadSnapshot {
    const normalizedSessionId = sessionId.trim()
    const filePath = this.getPayloadFilePath(normalizedSessionId)

    if (!normalizedSessionId || !existsSync(filePath)) {
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }

    try {
      const raw = readFileSync(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredChatPayloadFile>

      if (parsed.version !== 2) {
        return {
          sessionId: normalizedSessionId,
          userMessages: {},
          assistantMessages: {},
          toolResults: {},
        }
      }

      return {
        sessionId: normalizedSessionId,
        userMessages: this.normalizeUserMessages(parsed.userMessages),
        assistantMessages: this.normalizeSerializedMessages(parsed.assistantMessages, 'assistant'),
        toolResults: this.normalizeToolResults(parsed.toolResults),
      }
    } catch (error) {
      Log.tag('ChatPayloadStore').error(
        'failed to load workspace payload sync',
        { error, sessionId: normalizedSessionId }
      )
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
        assistantMessages: {},
        toolResults: {},
      }
    }
  }

  private getPayloadFilePath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId), WorkspacePayloadFileName)
  }

  private buildStoredPayload(
    normalized: ChatSessionWorkspacePayloadSnapshot
  ): StoredChatPayloadFile {
    return {
      version: 2,
      savedAt: Date.now(),
      userMessages: normalized.userMessages,
      assistantMessages: normalized.assistantMessages,
      toolResults: normalized.toolResults,
    }
  }

  private async hasUnchangedPayloadContent(
    filePath: string,
    normalized: ChatSessionWorkspacePayloadSnapshot
  ): Promise<boolean> {
    if (!existsSync(filePath)) {
      return false
    }

    const existing = await this.loadSessionPayloads(normalized.sessionId)
    return this.payloadContentFingerprint(existing) === this.payloadContentFingerprint(normalized)
  }

  private hasUnchangedPayloadContentSync(
    filePath: string,
    normalized: ChatSessionWorkspacePayloadSnapshot
  ): boolean {
    if (!existsSync(filePath)) {
      return false
    }

    const existing = this.loadSessionPayloadsSync(normalized.sessionId)
    return this.payloadContentFingerprint(existing) === this.payloadContentFingerprint(normalized)
  }

  private payloadContentFingerprint(snapshot: ChatSessionWorkspacePayloadSnapshot): string {
    return this.stableJsonStringify({
      version: 2,
      userMessages: snapshot.userMessages,
      assistantMessages: snapshot.assistantMessages,
      toolResults: snapshot.toolResults,
    })
  }

  private stableJsonStringify(value: unknown): string {
    return JSON.stringify(value, (_key, item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return item
      }

      return Object.fromEntries(
        Object.keys(item as Record<string, unknown>)
          .sort()
          .map((key) => [key, (item as Record<string, unknown>)[key]])
      )
    })
  }

  private normalizeSnapshot(
    snapshot: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
    return {
      sessionId: snapshot.sessionId.trim(),
      userMessages: this.normalizeUserMessages(snapshot.userMessages),
      assistantMessages: this.normalizeSerializedMessages(
        snapshot.assistantMessages,
        'assistant'
      ),
      toolResults: this.normalizeToolResults(snapshot.toolResults),
    }
  }

  private async normalizeSnapshotForSave(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): Promise<ChatSessionWorkspacePayloadSnapshot> {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) {
      return normalized
    }

    const existing = await this.loadSessionPayloads(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  private normalizeSnapshotForSaveSync(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions
  ): ChatSessionWorkspacePayloadSnapshot {
    const normalized = this.normalizeSnapshot(snapshot)
    if (!options.preserveContentAddressedToolResults) {
      return normalized
    }

    const existing = this.loadSessionPayloadsSync(normalized.sessionId)
    return this.mergeContentAddressedToolResults(existing, normalized)
  }

  private mergeContentAddressedToolResults(
    existing: ChatSessionWorkspacePayloadSnapshot,
    next: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
    const nextHashes = new Set(
      Object.values(next.toolResults).map((payload) =>
        payload.hash ?? this.hashSerializedToolResult(payload.serializedResult)
      )
    )
    const preserved = Object.fromEntries(
      Object.entries(existing.toolResults).filter(([key, payload]) =>
        this.isContentAddressedToolPayload(key, payload) &&
        nextHashes.has(payload.hash ?? this.hashSerializedToolResult(payload.serializedResult))
      )
    )

    if (Object.keys(preserved).isEmpty) {
      return next
    }

    return {
      ...next,
      toolResults: {
        ...preserved,
        ...next.toolResults,
      },
    }
  }

  private isContentAddressedToolPayload(
    key: string,
    payload: ChatSessionWorkspaceToolResultPayload
  ): boolean {
    return key.startsWith('ctx-payload:') || payload.payloadRef?.startsWith('ctx-payload:') === true
  }

  private hashSerializedToolResult(serializedResult: string): string {
    return createHash('sha256').update(serializedResult).digest('hex')
  }

  private normalizeSerializedMessages(
    messages: Record<string, SerializedMessage> | undefined,
    expectedRole: 'user' | 'assistant'
  ): Record<string, SerializedMessage> {
    if (!messages || !isObject(messages)) {
      return {}
    }

    return Object.fromEntries(
      Object.entries(messages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          !!message && isObject(message) &&
          message.role === expectedRole && isArray(message.textBlocks) && isArray(message.toolCalls)
      )
    )
  }

  private normalizeUserMessages(
    userMessages: Record<string, SerializedMessage> | undefined
  ): Record<string, SerializedMessage> {
    return this.normalizeSerializedMessages(userMessages, 'user')
  }

  private normalizeToolResults(
    toolResults: Record<string, any> | undefined
  ): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!toolResults || !isObject(toolResults)) {
      return {}
    }

    return Object.fromEntries(
      Object.entries(toolResults).flatMap(([toolCallId, payload]) => {
        if (!toolCallId.trim()) {
          return []
        }

        const normalizedPayload = this.normalizeToolResultPayload(payload)
        return normalizedPayload ? [[toolCallId, normalizedPayload] as const] : []
      })
    )
  }

  private normalizeToolResultPayload(
    payload: any
  ): Nullable<ChatSessionWorkspaceToolResultPayload> {
    if (isPlainObject(payload)) {
      const serializedResult = payload.serializedResult
      const displayResult = payload.displayResult

      if (isString(serializedResult) &&
        !serializedResult.isBlank &&
        !Object.is(displayResult, undefined)
      ) {
        const toolCallId = isString(payload.toolCallId) && !payload.toolCallId.isBlank
          ? payload.toolCallId.trim()
          : undefined
        const toolName = isString(payload.toolName) && !payload.toolName.isBlank
          ? payload.toolName.trim()
          : undefined
        const payloadRef = isString(payload.payloadRef) && !payload.payloadRef.isBlank
          ? payload.payloadRef.trim()
          : undefined
        const hash = isString(payload.hash) && !payload.hash.isBlank
          ? payload.hash.trim()
          : undefined

        const normalized: ChatSessionWorkspaceToolResultPayload = {
          serializedResult,
          displayResult: compactToolResultForDisplay(displayResult),
        }
        if (toolCallId) {
          normalized.toolCallId = toolCallId
        }
        if (toolName) {
          normalized.toolName = toolName
        }
        if (payloadRef) {
          normalized.payloadRef = payloadRef
        }
        if (hash) {
          normalized.hash = hash
        }

        return normalized
      }
    }

    return null
  }
}

export { ChatPayloadStore }
