import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@velaros/core'
import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'
import { compactToolResultForDisplay } from '@velaros/core/utils/toolResultSerialization'

import { storagePathService } from '../core/PathService'

const PayloadRootDirectoryName = 'payloads'
const UserMessagePayloadDirectoryName = 'messages/user'
const AssistantMessagePayloadDirectoryName = 'messages/assistant'
const ToolPayloadDirectoryName = 'tools'
const PayloadBlobVersion = 1

interface StoredMessagePayloadBlob {
  version: typeof PayloadBlobVersion
  key: string
  message: SerializedMessage
}

interface StoredToolPayloadBlob {
  version: typeof PayloadBlobVersion
  key: string
  payload: ChatSessionWorkspaceToolResultPayload
}

interface SaveSessionPayloadOptions {
  preserveContentAddressedToolResults?: boolean
}

/**
 * Workspace payload v3：message/tool blobs。
 *
 * 旧 `.velaros-chat-payloads.json` 被废弃。用户/助手 serialized message 和工具结果
 * 分别保存成独立 blob 文件，避免长会话中任何一个 payload 变化都重写整张 map。
 */
class ChatPayloadStore {
  public async saveSessionPayloads(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): Promise<void> {
    const normalized = await this.normalizeSnapshotForSave(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (this.isEmptySnapshot(normalized)) {
      await rm(root, { recursive: true, force: true })
      return
    }

    await Promise.all([
      mkdir(this.getUserMessagePayloadDir(normalized.sessionId), { recursive: true }),
      mkdir(this.getAssistantMessagePayloadDir(normalized.sessionId), { recursive: true }),
      mkdir(this.getToolPayloadDir(normalized.sessionId), { recursive: true }),
    ])

    await Promise.all([
      this.writeMessageBlobs(
        this.getUserMessagePayloadDir(normalized.sessionId),
        normalized.userMessages
      ),
      this.writeMessageBlobs(
        this.getAssistantMessagePayloadDir(normalized.sessionId),
        normalized.assistantMessages
      ),
      this.writeToolBlobs(this.getToolPayloadDir(normalized.sessionId), normalized.toolResults),
    ])
  }

  public saveSessionPayloadsSync(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    options: SaveSessionPayloadOptions = {}
  ): void {
    const normalized = this.normalizeSnapshotForSaveSync(snapshot, options)
    const root = this.getPayloadRootPath(normalized.sessionId)

    if (this.isEmptySnapshot(normalized)) {
      rmSync(root, { recursive: true, force: true })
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
  }

  public async loadSessionPayloads(sessionId: string): Promise<ChatSessionWorkspacePayloadSnapshot> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return this.emptySnapshot(normalizedSessionId)
    }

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
    }
  }

  private loadSessionPayloadsSync(sessionId: string): ChatSessionWorkspacePayloadSnapshot {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return this.emptySnapshot(normalizedSessionId)
    }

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
    }
  }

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

  private loadMessageBlobsSync(
    dir: string,
    expectedRole: SerializedMessage['role']
  ): Record<string, SerializedMessage> {
    if (!existsSync(dir)) {
      return {}
    }
    return Object.fromEntries(
      readdirSyncSafe(dir)
        .map((file) =>
          this.normalizeMessageBlob(readFileSync(join(dir, file), 'utf-8'), expectedRole)
        )
        .filter((entry): entry is [string, SerializedMessage] => !!entry)
    )
  }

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

  private loadToolBlobsSync(dir: string): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!existsSync(dir)) {
      return {}
    }
    return Object.fromEntries(
      readdirSyncSafe(dir)
        .map((file) => this.normalizeToolBlob(readFileSync(join(dir, file), 'utf-8')))
        .filter((entry): entry is [string, ChatSessionWorkspaceToolResultPayload] => !!entry)
    )
  }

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
      ) {
        return null
      }
      const normalized = this.normalizeSerializedMessages({ [parsed.key]: parsed.message }, expectedRole)
      const message = normalized[parsed.key]
      return message ? [parsed.key, message] : null
    } catch {
      return null
    }
  }

  private normalizeToolBlob(raw: string): Nullable<[string, ChatSessionWorkspaceToolResultPayload]> {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredToolPayloadBlob>
      if (
        parsed.version !== PayloadBlobVersion ||
        !isString(parsed.key) ||
        !parsed.payload ||
        !isObject(parsed.payload)
      ) {
        return null
      }
      const payload = this.normalizeToolResultPayload(parsed.payload)
      return payload ? [parsed.key, payload] : null
    } catch {
      return null
    }
  }

  private async deleteUnreferencedBlobs(dir: string, keys: Set<string>): Promise<void> {
    const referenced = new Set(Array.from(keys, (key) => `${this.hashKey(key)}.json`))
    const files = await this.listBlobFiles(dir)
    await Promise.all(
      files
        .filter((file) => !referenced.has(file))
        .map((file) => rm(join(dir, file), { force: true }))
    )
  }

  private deleteUnreferencedBlobsSync(dir: string, keys: Set<string>): void {
    if (!existsSync(dir)) {
      return
    }
    const referenced = new Set(Array.from(keys, (key) => `${this.hashKey(key)}.json`))
    for (const file of readdirSyncSafe(dir)) {
      if (!referenced.has(file)) {
        rmSync(join(dir, file), { force: true })
      }
    }
  }

  private async listBlobFiles(dir: string): Promise<string[]> {
    return (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'))
  }

  private async writeJsonBlobIfChanged<T>(path: string, payload: T): Promise<void> {
    const content = JSON.stringify(payload)
    const existing = await readFile(path, 'utf-8').catch(() => null)
    if (existing === content) {
      return
    }
    await writeJsonFileAtomically(path, payload)
  }

  private writeJsonBlobIfChangedSync<T>(path: string, payload: T): void {
    const content = JSON.stringify(payload)
    if (existsSync(path) && readFileSync(path, 'utf-8') === content) {
      return
    }
    writeJsonFileAtomicallySync(path, payload)
  }

  private getBlobPath(dir: string, key: string): string {
    return join(dir, `${this.hashKey(key)}.json`)
  }

  private hashKey(key: string): string {
    return createHash('sha256').update(key).digest('hex')
  }

  private getPayloadRootPath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId), PayloadRootDirectoryName)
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

  private isEmptySnapshot(snapshot: ChatSessionWorkspacePayloadSnapshot): boolean {
    return (
      Object.keys(snapshot.userMessages).isEmpty &&
      Object.keys(snapshot.assistantMessages).isEmpty &&
      Object.keys(snapshot.toolResults).isEmpty
    )
  }

  private emptySnapshot(sessionId: string): ChatSessionWorkspacePayloadSnapshot {
    return {
      sessionId,
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    }
  }

  private normalizeSnapshot(
    snapshot: ChatSessionWorkspacePayloadSnapshot
  ): ChatSessionWorkspacePayloadSnapshot {
    return {
      sessionId: snapshot.sessionId.trim(),
      userMessages: this.normalizeSerializedMessages(snapshot.userMessages, 'user'),
      assistantMessages: this.normalizeSerializedMessages(snapshot.assistantMessages, 'assistant'),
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

    return Object.keys(preserved).isEmpty
      ? next
      : {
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
    expectedRole: SerializedMessage['role']
  ): Record<string, SerializedMessage> {
    if (!messages || !isObject(messages)) {
      return {}
    }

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
    if (!isPlainObject(payload)) {
      return null
    }

    const serializedResult = payload.serializedResult
    const displayResult = payload.displayResult
    if (
      !isString(serializedResult) ||
      serializedResult.isBlank ||
      Object.is(displayResult, undefined)
    ) {
      return null
    }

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

  private optionalTrimmedString(value: unknown): string | undefined {
    return isString(value) && !value.isBlank ? value.trim() : undefined
  }
}

function readdirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.json'))
  } catch {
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
