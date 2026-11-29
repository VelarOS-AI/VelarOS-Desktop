/** 选择已结算回答并固定它在源历史中的可见区间。 */
import { isArray, isFiniteNumber, isRecord } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import type { SessionManifest, StoredMessageEnvelope } from '../types/HistoryTypes'

export function buildForkManifest(
  source: SessionManifest,
  messages: readonly StoredMessageEnvelope[],
  sessionId: string,
  messageId: string
): SessionManifest {
  const markers = isArray(source.session.messageRunMarkers)
    ? source.session.messageRunMarkers.filter(isRecord)
    : []
  const marker = markers.find((item) => item.messageId === messageId)
  const completedAt = marker?.timestamp
  const end =
    messages.findIndex((message) => message.id === messageId && message.role === 'assistant') + 1
  if (!end || marker?.status !== 'completed' || !isFiniteNumber(completedAt))
    throw userFacingError('VALIDATION', '分叉点必须是已完成的助手回答。', {
      key: 'chat.forkUnavailable',
    })

  const messageIds = new Set(messages.slice(0, end).map((message) => message.id))
  const scriptIds = new Set(
    messages
      .slice(0, end)
      .flatMap((message) =>
        message.blocks.flatMap((block) =>
          isRecord(block) && block.type === 'script-execution' ? [block.id] : []
        )
      )
  )
  const allScriptIds = new Set(
    messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        isRecord(block) && block.type === 'script-execution' ? [block.id] : []
      )
    )
  )
  const workerThreads = source.workerThreads
    .filter(({ summary }) =>
      allScriptIds.has(summary.anchorId)
        ? scriptIds.has(summary.anchorId)
        : isFiniteNumber(summary.startedAt) && summary.startedAt <= completedAt
    )
    .map((thread) => ({ ...thread, sourceSessionId: thread.sourceSessionId ?? source.sessionId }))
  const chunks = source.timeline.chunks
    .filter((chunk) => chunk.start < end)
    .map((chunk) => ({
      ...chunk,
      end: Math.min(end, chunk.end),
      inherited: chunk.inherited ?? {
        sessionId: source.sessionId,
        key: source.timeline.key,
        end: chunk.end,
      },
    }))
  const now = Date.now()
  const {
    personId,
    folderId,
    title,
    selectedModel,
    selectedProvider,
    executionModes,
    activeBranchId,
  } = source.session
  return {
    version: 2,
    sessionId,
    savedAt: now,
    session: {
      id: sessionId,
      personId,
      folderId,
      title,
      selectedModel,
      selectedProvider,
      executionModes,
      activeBranchId,
      createdAt: now,
      updatedAt: now,
      titleManuallyEdited: true,
      isMemberPinned: false,
      rootSidebarOrder: null,
      archivedAt: null,
      isStreaming: false,
      messageRunMarkers: markers.filter((item) => messageIds.has(String(item.messageId))),
    },
    timeline: { key: source.timeline.key, messageCount: end, chunks },
    workerThreads,
    fork: { sessionId: source.sessionId, messageId },
  }
}
