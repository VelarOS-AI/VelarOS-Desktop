import type { ChatContextEvidenceRecord } from '@shared/types'

import {
  type ChatContextRetrievalIndexSnapshot,
  ChatContextRetrievalIndexVersion,
} from '../../storage/chat/ContextRetrievalIndexStore'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { ChatStateStore } from '../../storage/chat/StateStore'

import {
  IndexedToolDisplayChars,
  IndexedToolResultChars,
} from './Limits'
import {
  getMessageText,
  getMessageToolBlocks,
} from './Messages'
import {
  collectReferencedArtifactPaths,
  collectReferencedLogPaths,
} from './References'
import {
  stringifyPayload,
  truncate,
} from './Text'

interface SessionContextSnapshotForIndex {
  contextView: LooseOptional<{
    evidenceLedger?: ChatContextEvidenceRecord[]
  }>
  evidenceLedger: ChatContextEvidenceRecord[]
}

class ContextRetrievalIndexBuilder {
  constructor(
    private readonly payloadStore: ChatPayloadStore,
    private readonly stateStore: ChatStateStore
  ) {}

  public async build(sessionId: string): Promise<ChatContextRetrievalIndexSnapshot> {
    const [messages, payloads, contextSnapshot] = await Promise.all([
      this.stateStore.loadSessionMessages(sessionId),
      this.payloadStore.loadSessionPayloads(sessionId),
      this.loadSessionContextSnapshotForIndex(sessionId),
    ])
    const evidence = this.dedupeEvidence([
      ...(contextSnapshot.contextView?.evidenceLedger ?? []),
      ...contextSnapshot.evidenceLedger,
    ])

    return {
      version: ChatContextRetrievalIndexVersion,
      sessionId,
      builtAt: Date.now(),
      sourceFingerprint: {
        stateMtimeMs: null,
        payloadMtimeMs: null,
        payloadFingerprint: null,
      },
      messages: messages.map((message, index) => {
        const text = getMessageText(message)
        const toolBlocks = getMessageToolBlocks(message)
        const toolNames = [...new Set(toolBlocks.map((block) => block.toolName))]
        const searchableText = [
          text,
          message.role,
          message.id,
          ...toolNames,
          ...toolBlocks.map((block) => stringifyPayload(block.args, 1_000)),
        ].join('\n')

        return {
          handleId: `message:${index}`,
          messageId: message.id,
          messageIndex: index,
          role: message.role,
          timestamp: message.timestamp,
          text,
          searchableText,
          summary: truncate(text || `${message.role} message`, 240),
          toolNames,
        }
      }),
      toolPayloads: Object.entries(payloads.toolResults).map(([storageKey, payload]) => {
        const payloadRef = payload.payloadRef ?? (storageKey.startsWith('ctx-payload:')
          ? storageKey
          : null)
        const toolCallId = payload.toolCallId ?? storageKey

        return {
          handleId: payloadRef ?? `tool:${toolCallId}`,
          toolCallId,
          searchableText: [
            toolCallId,
            payloadRef,
            payload.toolName,
            truncate(payload.serializedResult, IndexedToolResultChars),
            stringifyPayload(payload.displayResult, IndexedToolDisplayChars),
          ].filter((item): item is string => Boolean(item)).join('\n'),
          logReferences: collectReferencedLogPaths(payload.serializedResult, payload.displayResult),
          artifactReferences: collectReferencedArtifactPaths(
            payload.serializedResult,
            payload.displayResult
          ),
        }
      }),
      evidence,
    }
  }

  private async loadSessionContextSnapshotForIndex(
    sessionId: string
  ): Promise<SessionContextSnapshotForIndex> {
    const maybeStateStore = this.stateStore as {
      loadSessionContextSnapshot?: (sessionId: string) => Promise<SessionContextSnapshotForIndex>
    }
    if (!isFunction(maybeStateStore.loadSessionContextSnapshot)) {
      return {
        contextView: null,
        evidenceLedger: [],
      }
    }

    const snapshot = await maybeStateStore.loadSessionContextSnapshot(sessionId)
    return {
      contextView: snapshot.contextView,
      evidenceLedger:isArray(snapshot.evidenceLedger) ? snapshot.evidenceLedger : [],
    }
  }

  private dedupeEvidence(
    records: ChatContextEvidenceRecord[]
  ): ChatContextEvidenceRecord[] {
    const seen = new Set<string>()
    const deduped: ChatContextEvidenceRecord[] = []

    for (const record of records) {
      if (!record.id || seen.has(record.id)) {
        continue
      }

      seen.add(record.id)
      deduped.push(record)
    }

    return deduped
  }
}

export { ContextRetrievalIndexBuilder }
