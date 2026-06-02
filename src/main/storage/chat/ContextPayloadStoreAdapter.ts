import {
  createContextPayloadRef,
  type ContextPayloadRecord,
  type ContextPayloadStore,
} from '@velaros/agent-runtime'

import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
} from '@shared/types'

import type { ChatPayloadStore } from './PayloadStore'

type ChatPayloadStoreLike = Pick<
  ChatPayloadStore,
  'loadSessionPayloads' | 'saveSessionPayloads'
>

interface ResolvedStoredContextPayload {
  key: string
  payload: ChatSessionWorkspaceToolResultPayload
}

class ChatContextPayloadStoreAdapter implements ContextPayloadStore {
  public constructor(private readonly payloadStore: ChatPayloadStoreLike) {}

  public async findByHash(
    sessionId: string,
    hash: string
  ): Promise<ContextPayloadRecord | null> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const resolved = this.findStoredPayloadByHash(snapshot, hash)

    return resolved ? this.toContextPayloadRecord(snapshot.sessionId, resolved) : null
  }

  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    const snapshot = await this.payloadStore.loadSessionPayloads(record.sessionId)
    const existing = this.findStoredPayloadByHash(snapshot, record.hash)

    if (existing) {
      return this.toContextPayloadRecord(snapshot.sessionId, existing)
    }

    const payloadRef = record.payloadRef || createContextPayloadRef(record.sessionId, record.hash)
    const nextSnapshot: ChatSessionWorkspacePayloadSnapshot = {
      ...snapshot,
      sessionId: record.sessionId,
      toolResults: {
        ...snapshot.toolResults,
        [payloadRef]: {
          serializedResult: record.serializedResult,
          displayResult: record.serializedResult,
          toolCallId: record.toolCallId,
          toolName: record.toolName,
          payloadRef,
          hash: record.hash,
        },
      },
    }

    await this.payloadStore.saveSessionPayloads(nextSnapshot)

    return {
      ...record,
      payloadRef,
    }
  }

  public async listForSession(sessionId: string): Promise<ContextPayloadRecord[]> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)

    return Object.entries(snapshot.toolResults)
      .filter(([, payload]) => Boolean(payload.payloadRef && payload.hash))
      .map(([key, payload]) =>
        this.toContextPayloadRecord(snapshot.sessionId, { key, payload })
      )
  }

  private findStoredPayloadByHash(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    hash: string
  ): ResolvedStoredContextPayload | null {
    const payloadRef = createContextPayloadRef(snapshot.sessionId, hash)
    const direct = snapshot.toolResults[payloadRef]

    if (direct) {
      return { key: payloadRef, payload: direct }
    }

    for (const [key, payload] of Object.entries(snapshot.toolResults)) {
      if (payload.hash === hash || payload.payloadRef === payloadRef) {
        return { key, payload }
      }
    }

    return null
  }

  private toContextPayloadRecord(
    sessionId: string,
    resolved: ResolvedStoredContextPayload
  ): ContextPayloadRecord {
    const payloadRef = resolved.payload.payloadRef || resolved.key
    const hash = resolved.payload.hash || payloadRef.split(':').at(-1) || ''

    return {
      sessionId,
      hash,
      payloadRef,
      toolCallId: resolved.payload.toolCallId || resolved.key,
      toolName: resolved.payload.toolName || 'unknown',
      serializedResult: resolved.payload.serializedResult,
      chars: resolved.payload.serializedResult.length,
      createdAt: 0,
    }
  }
}

export { ChatContextPayloadStoreAdapter }
