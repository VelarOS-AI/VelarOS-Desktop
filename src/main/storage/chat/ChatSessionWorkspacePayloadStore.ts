import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '../../../shared/types'
import { compactToolResultForDisplay } from '../../../shared/utils/toolResultSerialization'
import { WorkspaceInternalEntryNames } from '../../../shared/constants/workspaceVisibility'
import { storagePathService } from '../core/PathService'

interface StoredChatSessionWorkspacePayloadFile {
  version: 2
  savedAt: number
  userMessages: Record<string, SerializedMessage>
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
}

const WorkspacePayloadFileName = WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS

class ChatSessionWorkspacePayloadStore {
  async saveSessionPayloads(snapshot: ChatSessionWorkspacePayloadSnapshot): Promise<void> {
    const normalized = this.normalizeSnapshot(snapshot)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      !Object.keys(normalized.userMessages).length &&
      !Object.keys(normalized.assistantMessages).length &&
      !Object.keys(normalized.toolResults).length
    ) {
      await rm(filePath, { force: true })
      return
    }

    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(
      filePath,
      JSON.stringify({
        version: 2,
        savedAt: Date.now(),
        userMessages: normalized.userMessages,
        assistantMessages: normalized.assistantMessages,
        toolResults: normalized.toolResults,
      } satisfies StoredChatSessionWorkspacePayloadFile),
      'utf-8'
    )
  }

  /** 同步写入，仅在 beforeunload / sendSync 通道中使用，确保关闭前数据落盘。 */
  saveSessionPayloadsSync(snapshot: ChatSessionWorkspacePayloadSnapshot): void {
    const normalized = this.normalizeSnapshot(snapshot)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      !Object.keys(normalized.userMessages).length &&
      !Object.keys(normalized.assistantMessages).length &&
      !Object.keys(normalized.toolResults).length
    ) {
      rmSync(filePath, { force: true })
      return
    }

    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(
      filePath,
      JSON.stringify({
        version: 2,
        savedAt: Date.now(),
        userMessages: normalized.userMessages,
        assistantMessages: normalized.assistantMessages,
        toolResults: normalized.toolResults,
      } satisfies StoredChatSessionWorkspacePayloadFile),
      'utf-8'
    )
  }

  async loadSessionPayloads(sessionId: string): Promise<ChatSessionWorkspacePayloadSnapshot> {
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
      const parsed = JSON.parse(raw) as Partial<StoredChatSessionWorkspacePayloadFile>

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
      Log.tag('ChatSessionWorkspacePayloadStore').error(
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

  private getPayloadFilePath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId), WorkspacePayloadFileName)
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

  private normalizeSerializedMessages(
    messages: Record<string, SerializedMessage> | undefined,
    expectedRole: 'user' | 'assistant'
  ): Record<string, SerializedMessage> {
    if (!messages || typeof messages !== 'object') {
      return {}
    }

    return Object.fromEntries(
      Object.entries(messages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          !!message &&
          typeof message === 'object' &&
          message.role === expectedRole &&
          Array.isArray(message.textBlocks) &&
          Array.isArray(message.toolCalls)
      )
    )
  }

  private normalizeUserMessages(
    userMessages: Record<string, SerializedMessage> | undefined
  ): Record<string, SerializedMessage> {
    return this.normalizeSerializedMessages(userMessages, 'user')
  }

  private normalizeToolResults(
    toolResults: Record<string, unknown> | undefined
  ): Record<string, ChatSessionWorkspaceToolResultPayload> {
    if (!toolResults || typeof toolResults !== 'object') {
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
    payload: unknown
  ): ChatSessionWorkspaceToolResultPayload | null {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const serializedResult = Reflect.get(payload, 'serializedResult')
      const displayResult = Reflect.get(payload, 'displayResult')

      if (
        typeof serializedResult === 'string' &&
        !serializedResult.isBlank &&
        Object.prototype.hasOwnProperty.call(payload, 'displayResult')
      ) {
        return {
          serializedResult,
          displayResult: compactToolResultForDisplay(displayResult),
        }
      }
    }

    return null
  }
}

export { ChatSessionWorkspacePayloadStore }
