import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '../../../shared/types'
import {
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
} from '../../../shared/utils/toolResultSerialization'
import { WorkspaceInternalEntryNames } from '../../../shared/constants/workspaceVisibility'
import { storagePathService } from '../core/PathService'

interface StoredChatSessionWorkspacePayloadFile {
  version: 2
  savedAt: number
  userMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
}

const WorkspacePayloadFileName = WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS

class ChatSessionWorkspacePayloadStore {
  async saveSessionPayloads(snapshot: ChatSessionWorkspacePayloadSnapshot): Promise<void> {
    const normalized = this.normalizeSnapshot(snapshot)
    const filePath = this.getPayloadFilePath(normalized.sessionId)

    if (
      !Object.keys(normalized.userMessages).length &&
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
          toolResults: {},
        }
      }

      return {
        sessionId: normalizedSessionId,
        userMessages: this.normalizeUserMessages(parsed.userMessages),
        toolResults: this.normalizeToolResults(parsed.toolResults),
      }
    } catch {
      return {
        sessionId: normalizedSessionId,
        userMessages: {},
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
      toolResults: this.normalizeToolResults(snapshot.toolResults),
    }
  }

  private normalizeUserMessages(
    userMessages: Record<string, SerializedMessage> | undefined
  ): Record<string, SerializedMessage> {
    if (!userMessages || typeof userMessages !== 'object') {
      return {}
    }

    return Object.fromEntries(
      Object.entries(userMessages).filter(
        ([messageId, message]) =>
          !!messageId.trim() &&
          !!message &&
          typeof message === 'object' &&
          message.role === 'user' &&
          Array.isArray(message.textBlocks) &&
          Array.isArray(message.toolCalls)
      )
    )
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

      if (typeof serializedResult === 'string' && !serializedResult.isBlank) {
        const hasDisplayResult = Object.prototype.hasOwnProperty.call(payload, 'displayResult')
        const rawDisplayResult = hasDisplayResult
          ? Reflect.get(payload, 'displayResult')
          : deserializeSerializedToolResult(serializedResult)

        return {
          serializedResult,
          displayResult: compactToolResultForDisplay(rawDisplayResult),
        }
      }
    }

    return null
  }
}

export { ChatSessionWorkspacePayloadStore }
