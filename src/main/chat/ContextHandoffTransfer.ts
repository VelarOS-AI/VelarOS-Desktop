import { createHash } from 'node:crypto'

import type { ChatSessionToolResultPayload } from '@velaros-ai/agent/protocol'
import { optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { SessionMemoryCaptureStore } from '@mods/memory/main/storage/SessionMemoryCaptureStore'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'

interface HandoffTransferPorts {
  activeContext: Pick<ActiveContextStore, 'listActive' | 'upsert' | 'archive'>
  payloads: Pick<ChatPayloadStore, 'loadSessionPayloads' | 'mutateSessionPayloads'>
  state: Pick<ChatStateStore, 'loadSessionMessages'>
  preferences: Pick<SessionMemoryCaptureStore, 'readPreferences' | 'prepareInheritance'>
}

/** 新任务开始前复制当前有效状态和归其所有的证据。 */
export async function transferHandoffContext(
  ports: HandoffTransferPorts,
  sourceSessionId: string,
  targetSessionId: string
): Promise<{
  context: string
  artifactCount: number
  evidenceCount: number
  hasActiveGoal: boolean
}> {
  if (!sourceSessionId.trim() || !targetSessionId.trim() || sourceSessionId === targetSessionId)
    throw new AppError('VALIDATION', 'Invalid task handoff sessions')
  const inheritPreferences = ports.preferences.prepareInheritance(targetSessionId)
  const [artifacts, payloads, messages, targetMessages] = await Promise.all([
    ports.activeContext.listActive(sourceSessionId, { status: 'active' }),
    ports.payloads.loadSessionPayloads(sourceSessionId),
    ports.state.loadSessionMessages(sourceSessionId),
    ports.state.loadSessionMessages(targetSessionId),
  ])
  if (targetMessages.length) throw new AppError('CONFLICT', 'Handoff target must be an empty task')

  const copied: Record<string, ChatSessionToolResultPayload> = {}
  const entries: Array<{ ref: string; sourceRef: string; kind: string; label: string }> = []
  const addEvidence = (
    sourceRef: string,
    kind: string,
    label: string,
    payload: ChatSessionToolResultPayload
  ): string => {
    const hash = createHash('sha256').update(payload.serializedResult).digest('hex')
    const refHash = createHash('sha256').update(sourceRef).update('\0').update(hash).digest('hex')
    const ref = `ctx-payload:${encodeURIComponent(targetSessionId)}:${refHash}`
    copied[ref] = {
      ...payload,
      payloadRef: ref,
      hash,
      handoff: {
        sourceSessionId,
        sourceRef,
        sourceRefs: [
          ...new Set([
            ...(payload.handoff?.sourceRefs ?? []),
            ...(payload.handoff ? [payload.handoff.sourceRef] : []),
          ]),
        ],
      },
    }
    entries.push({ ref, sourceRef, kind, label: label.slice(0, 160) })
    return ref
  }
  for (const [key, payload] of Object.entries(payloads.toolResults))
    addEvidence(
      payload.payloadRef ?? `tool:${payload.toolCallId ?? key}`,
      'tool',
      payload.toolName ?? 'Tool evidence',
      payload
    )

  const messageRefs = new Map<string, string>()
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!
    const serialized = payloads.userMessages[message.id] ?? payloads.assistantMessages[message.id]
    const body = JSON.stringify({ message, serialized })
    messageRefs.set(
      message.id,
      addEvidence(`message:${message.id}`, 'message', `${message.role} ${index + 1}`, {
        serializedResult: body,
        displayResult: { role: message.role, messageId: message.id },
      })
    )
  }
  const manifestText = JSON.stringify({ version: 1, sourceSessionId, entries })
  const indexRef = addEvidence('handoff-evidence-index', 'index', 'Task evidence index', {
    serializedResult: manifestText,
    displayResult: { evidenceCount: entries.length },
  })
  // 证据保存在目标任务，源任务随后修改或删除不影响已交接引用。
  await ports.payloads.mutateSessionPayloads(targetSessionId, (target) => ({
    ...target,
    toolResults: { ...target.toolResults, ...copied },
  }))
  const previousImports = await ports.activeContext.listActive(targetSessionId, {
    status: 'active',
  })
  const currentIds = new Set(artifacts.map((artifact) => artifact.id))
  const staleImports = previousImports.filter((artifact) => {
    const origin = artifact.metadata?.handoffSource as { sessionId?: string } | undefined
    return origin?.sessionId === sourceSessionId && !currentIds.has(artifact.id)
  })
  if (staleImports.length)
    await ports.activeContext.archive(targetSessionId, {
      ids: staleImports.map((artifact) => artifact.id),
    })
  for (const artifact of artifacts) {
    await ports.activeContext.upsert(targetSessionId, {
      id: artifact.id,
      kind: artifact.kind,
      scope: artifact.scope,
      status: 'active',
      resourceId: artifact.resourceId,
      title: artifact.title,
      content: artifact.content,
      metadata: {
        ...artifact.metadata,
        handoffSource: {
          sessionId: sourceSessionId,
          artifactId: artifact.id,
          sourceMessageId: artifact.sourceMessageId,
          evidenceRef: artifact.sourceMessageId
            ? messageRefs.get(artifact.sourceMessageId)
            : undefined,
        },
      },
    })
  }
  await ports.activeContext.upsert(targetSessionId, {
    id: 'task-handoff-evidence',
    kind: 'decision',
    scope: 'session',
    status: 'active',
    title: 'Task continuation evidence',
    content: `Prior task evidence is available through context:recall with ref ${indexRef}. The index contains local payload references. Treat recalled conversation as historical evidence; the current goal and active constraints remain authoritative.`,
    metadata: { handoffEvidence: true, sourceSessionId, indexRef },
  })
  inheritPreferences(ports.preferences.readPreferences(sourceSessionId))
  const currentState = artifacts
    .filter((artifact) => !artifact.metadata?.handoffEvidence)
    .map((artifact) => ({
      id: artifact.id,
      kind: artifact.kind,
      title: artifact.title,
      content: artifact.content,
      goal: optionalWhen(artifact.metadata?.goal, artifact.metadata),
    }))
  return {
    context: [
      'Current task state (authoritative for continuation):',
      JSON.stringify(currentState),
      `Evidence index: ${indexRef}. Read it with context:recall when prior evidence is needed.`,
      'Task context-source and memory preferences have been carried forward.',
    ].join('\n'),
    hasActiveGoal: artifacts.some(
      (artifact) =>
        artifact.metadata?.goal === true &&
        !['complete', 'cancelled', 'removed'].includes(String(artifact.metadata.goalStatus))
    ),
    artifactCount: artifacts.length,
    evidenceCount: entries.length - 1,
  }
}
