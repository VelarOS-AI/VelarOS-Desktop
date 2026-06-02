
import type {
  ChatContextEvidenceRecord,
  ChatContextRetrievedPayload,
  ChatMessage,
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@shared/types'

import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { ChatStateStore } from '../../storage/chat/StateStore'

import {
  getMessageText,
  getMessageToolBlocks,
} from './Messages'
import { type ContextRetrievalReferenceReader } from './ReferenceReader'
import {
  collectReferencedArtifactPaths,
  collectReferencedLogPaths,
} from './References'
import {
  stringifyPayload,
  truncate,
} from './Text'

const ToolPayloadHandlePrefix = 'tool:'
const ContentAddressedPayloadRefPrefix = 'ctx-payload:'

interface ResolvedToolPayload {
  payload: ChatSessionWorkspaceToolResultPayload
  storageKey: string
  toolCallId: Nullable<string>
  payloadRef: Nullable<string>
}

class ContextRetrievalPayloadReader {
  constructor(
    private readonly payloadStore: ChatPayloadStore,
    private readonly stateStore: ChatStateStore,
    private readonly referenceReader: ContextRetrievalReferenceReader
  ) {}

  public resolveEvidencePayloadHandle(evidence: ChatContextEvidenceRecord): LooseOptional<string> {
    if (
      evidence.fullPayloadRef?.startsWith(ToolPayloadHandlePrefix) ||
      evidence.fullPayloadRef?.startsWith(ContentAddressedPayloadRefPrefix)
    ) {
      return evidence.fullPayloadRef
    }

    return evidence.toolCallId ? `${ToolPayloadHandlePrefix}${evidence.toolCallId}` : null
  }

  public async retrieveToolPayload(input: {
    sessionId: string
    handleId: string
    retrievalScopeId: string
    maxChars: number
    repeated: boolean
    retrievalCount: number
  }): Promise<ChatContextRetrievedPayload> {
    const snapshot = await this.payloadStore.loadSessionPayloads(input.sessionId)
    const resolved = this.resolveToolPayload(snapshot, input.handleId)

    if (!resolved) {
      return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'tool-result',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: 'Tool payload was not found in the session workspace payload store.',
        metadata: this.buildMissingToolPayloadMetadata(input.handleId),
      }
    }
    const { payload, toolCallId, payloadRef, storageKey } = resolved

    const logReferences = collectReferencedLogPaths(payload.serializedResult, payload.displayResult)
    const logSnippets = await this.referenceReader.readReferencedLogs(
      logReferences,
      Math.max(1_000, Math.floor(input.maxChars * 0.35))
    )
    const artifactReferences = collectReferencedArtifactPaths(
      payload.serializedResult,
      payload.displayResult
    )
    const artifactManifests =
      await this.referenceReader.readReferencedArtifactManifests(artifactReferences)
    const hasReferences = !logSnippets.isEmpty || !artifactManifests.isEmpty
    const serializedBudget = hasReferences
      ? Math.max(1_000, Math.floor(input.maxChars * 0.42))
      : input.maxChars
    const displayBudget = hasReferences
      ? Math.max(1_000, Math.floor(input.maxChars * 0.16))
      : Math.max(1_000, Math.floor(input.maxChars / 2))
    const content = [
      toolCallId ? `toolCallId: ${toolCallId}` : null,
      payload.toolName ? `toolName: ${payload.toolName}` : null,
      payloadRef ? `payloadRef: ${payloadRef}` : null,
      'serializedResult:',
      truncate(payload.serializedResult, serializedBudget),
      'displayResult:',
      stringifyPayload(payload.displayResult, displayBudget),
      !logSnippets.isEmpty
        ? `referencedLogs:\n${this.referenceReader.formatLogSnippets(logSnippets)}`
        : null,
      !artifactManifests.isEmpty
        ? `referencedArtifacts:\n${this.referenceReader.formatArtifactManifests(artifactManifests)}`
        : null,
    ]
      .filter((item): item is string => Boolean(item))
      .join('\n')

    return {
      handleId: input.handleId,
      sessionId: input.sessionId,
      found: true,
      kind: 'tool-result',
      content,
      repeated: input.repeated,
      retrievalCount: input.retrievalCount,
      warning: input.repeated
        ? 'This handle has already been retrieved in the current execution scope; use the returned content before retrieving it again.'
        : null,
      metadata: {
        toolCallId,
        payloadRef,
        storageKey,
        hash: payload.hash ?? null,
        retrievalScopeId: input.retrievalScopeId,
        referencedLogs: logSnippets.map((snippet) => ({
          path: snippet.path,
          source: snippet.source,
          size: snippet.size,
          truncated: snippet.truncated,
          warning: snippet.warning,
        })),
        referencedArtifacts: artifactManifests.map((artifact) => ({
          path: artifact.path,
          source: artifact.source,
          filename: artifact.filename,
          type: artifact.type,
          size: artifact.size,
          hasPreview: isNotNull(artifact.preview),
          warning: artifact.warning,
        })),
      },
    }
  }

  private resolveToolPayload(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    handleId: string
  ): Nullable<ResolvedToolPayload> {
    if (handleId.startsWith(ToolPayloadHandlePrefix)) {
      const toolCallId = handleId.slice(ToolPayloadHandlePrefix.length)
      const payload = snapshot.toolResults[toolCallId]

      return payload
        ? {
            payload,
            storageKey: toolCallId,
            toolCallId,
            payloadRef: payload.payloadRef ?? null,
          }
        : null
    }

    if (!handleId.startsWith(ContentAddressedPayloadRefPrefix)) {
      return null
    }

    const directPayload = snapshot.toolResults[handleId]
    if (directPayload) {
      return {
        payload: directPayload,
        storageKey: handleId,
        toolCallId: directPayload.toolCallId ?? null,
        payloadRef: directPayload.payloadRef ?? handleId,
      }
    }

    for (const [storageKey, payload] of Object.entries(snapshot.toolResults)) {
      if (payload.payloadRef !== handleId) {
        continue
      }

      return {
        payload,
        storageKey,
        toolCallId: payload.toolCallId ?? (storageKey.startsWith(ContentAddressedPayloadRefPrefix)
          ? null
          : storageKey),
        payloadRef: handleId,
      }
    }

    return null
  }

  private buildMissingToolPayloadMetadata(handleId: string): Record<string, unknown> {
    if (handleId.startsWith(ToolPayloadHandlePrefix)) {
      return { toolCallId: handleId.slice(ToolPayloadHandlePrefix.length) }
    }

    if (handleId.startsWith(ContentAddressedPayloadRefPrefix)) {
      return { payloadRef: handleId }
    }

    return { handleId }
  }

  public async retrieveMessagePayload(input: {
    sessionId: string
    handleId: string
    retrievalScopeId: string
    maxChars: number
    repeated: boolean
    retrievalCount: number
  }): Promise<ChatContextRetrievedPayload> {
    const index = Number.parseInt(input.handleId.slice('message:'.length), 10)
    if (!Number.isInteger(index) || index < 0) {
      return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: 'Invalid message handle index.',
      }
    }

    const messages = await this.stateStore.loadSessionMessages(input.sessionId)
    const message = messages[index]
    if (!message) {
      return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: 'Message was not found in the saved session state.',
        metadata: { index },
      }
    }

    const serialized = await this.loadSerializedMessage(input.sessionId, message)
    const text = getMessageText(message)
    const toolBlocks = getMessageToolBlocks(message)
    const content = [
      `messageIndex: ${index}`,
      `role: ${message.role}`,
      `timestamp: ${message.timestamp}`,
      text ? `text:\n${text}` : null,
      serialized ? `serialized:\n${stringifyPayload(serialized, input.maxChars)}` : null,
      !toolBlocks.isEmpty
        ? `toolBlocks:\n${stringifyPayload(
            toolBlocks.map((block) => ({
              toolCallId: block.toolCallId,
              toolName: block.toolName,
              args: block.args,
              error: block.error,
            })),
            Math.max(1_000, Math.floor(input.maxChars / 2))
          )}`
        : null,
    ]
      .filter((item): item is string => Boolean(item))
      .join('\n')

    return {
      handleId: input.handleId,
      sessionId: input.sessionId,
      found: true,
      kind: 'message',
      content: truncate(content, input.maxChars),
      repeated: input.repeated,
      retrievalCount: input.retrievalCount,
      warning: input.repeated
        ? 'This handle has already been retrieved in the current execution scope; avoid repeated retrieval loops.'
        : null,
      metadata: {
        index,
        messageId: message.id,
        retrievalScopeId: input.retrievalScopeId,
      },
    }
  }

  private async loadSerializedMessage(
    sessionId: string,
    message: ChatMessage
  ): Promise<LooseOptional<SerializedMessage>> {
    if (message.serialized) {
      return message.serialized
    }

    if (!message.serializedStoredInWorkspace) {
      return null
    }

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    return message.role === 'assistant'
      ? snapshot.assistantMessages[message.id]
      : snapshot.userMessages[message.id]
  }
}

export { ContextRetrievalPayloadReader }
