import {
  isArray,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isNotUndefined,
  isNull,
  isRecord,
  isUndefined,
  last,
  toNullable,
} from '@velaros-ai/core'

import type {
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointTreeEntry,
  ProjectRunAttributionBasis,
} from '@velaros/ipc'

import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type {
  ChatMessageProjectCheckpointDiff,
  ChatSession,
  ConversationCheckpoint,
  ConversationCheckpointRunChanges,
  ConversationCheckpointRunFile,
} from '@hooks/chat/runtime/models/chatTypes'

import { resolveAbsoluteMessageIndex } from './conversationCheckpoints.pure'

/**
 * 「本轮改动」的会话层（纯函数）：一轮开跑前的检查点带着 `runChanges: pending`，收尾采集的结果写回两处——
 * 检查点记下这一轮 Agent 改过的文件与它们前后的 git 对象（回溯按路径撤回用，随会话落盘），这一轮最后
 * 一个运行标记挂上带补丁的本轮改动（卡片用）。
 */

/** 这个会话最新一轮还等着收尾采集的检查点；没有为 null。 */
export function resolvePendingRunChangesCheckpoint(
  session: Pick<ChatSession, 'checkpoints'>
): Nullable<ConversationCheckpoint> {
  const latest = last(session.checkpoints.checkpoints)
  return latest?.runChanges?.status === 'pending' && !isEmpty(latest.workspaceSnapshot.roots)
    ? latest
    : null
}

/**
 * 两次会话状态之间刚结束的轮次：会话从忙变闲（跑完、中止、失败都算；等待确认 / 输入仍算忙），且最新
 * 一轮还等着收尾采集。
 */
export function findEndedRunCheckpoints(
  previousSessions: readonly ChatSession[],
  sessions: readonly ChatSession[]
): Array<{ sessionId: string; checkpointId: string }> {
  if (previousSessions === sessions) return []
  const ended: Array<{ sessionId: string; checkpointId: string }> = []
  let previousById: Nullable<Map<string, ChatSession>> = null
  for (const session of sessions) {
    if (isChatSessionBusy(session)) continue
    previousById ??= new Map(previousSessions.map((entry) => [entry.id, entry]))
    const before = previousById.get(session.id)
    if (!before || before === session || !isChatSessionBusy(before)) continue
    const checkpoint = resolvePendingRunChangesCheckpoint(session)
    if (checkpoint) ended.push({ sessionId: session.id, checkpointId: checkpoint.id })
  }
  return ended
}

/** 收尾采集的结果写回会话；检查点已经不在或已经采过时原样返回。 */
export function applyRunChangesCaptureToSession(
  session: ChatSession,
  checkpointId: string,
  capture: DesktopProjectRunChangesCaptureResult,
  capturedAt: number
): ChatSession {
  const runChanges: ConversationCheckpointRunChanges = {
    status: 'captured',
    capturedAt,
    basis: capture.basis,
    files: capture.changes.map(({ root, path, attribution, before, after }) => ({
      root,
      path,
      attribution,
      before,
      after,
    })),
  }
  return applyRoundCapture(session, checkpointId, capturedAt, runChanges, {
    capturedAt,
    changes: capture.changes.map(({ before: _before, after: _after, ...change }) => change),
    failedRoots: capture.failedRoots,
    error: null,
    attributionBasis: capture.basis,
  })
}

/** 收尾采集失败：卡片如实说读不出来；检查点仍等着补采（下一轮开跑前、回溯前再试一次）。 */
export function applyRunChangesCaptureErrorToSession(
  session: ChatSession,
  checkpointId: string,
  error: string,
  capturedAt: number
): ChatSession {
  return applyRoundCapture(session, checkpointId, capturedAt, null, {
    capturedAt,
    changes: [],
    failedRoots: [],
    error,
  })
}

function applyRoundCapture(
  session: ChatSession,
  checkpointId: string,
  capturedAt: number,
  runChanges: Nullable<ConversationCheckpointRunChanges>,
  diff: ChatMessageProjectCheckpointDiff
): ChatSession {
  const checkpoints = session.checkpoints.checkpoints
  const checkpointIndex = checkpoints.findIndex((checkpoint) => checkpoint.id === checkpointId)
  const checkpoint = checkpoints[checkpointIndex]
  if (!checkpoint || checkpoint.runChanges?.status !== 'pending') return session

  const markerIndex = findRoundRunMarkerIndex(session, checkpoint, checkpoints[checkpointIndex + 1])
  const marker = session.messageRunMarkers[markerIndex]
  return {
    ...session,
    updatedAt: capturedAt,
    checkpoints: runChanges
      ? {
          ...session.checkpoints,
          checkpoints: checkpoints.map((entry, index) =>
            index === checkpointIndex ? { ...entry, runChanges } : entry
          ),
        }
      : session.checkpoints,
    messageRunMarkers:
      marker && !marker.workspaceCheckpointDiff
        ? session.messageRunMarkers.map((entry, index) =>
            index === markerIndex ? { ...entry, workspaceCheckpointDiff: diff } : entry
          )
        : session.messageRunMarkers,
  }
}

/**
 * 这一轮（这个检查点起、下一个检查点之前的消息）最后一个运行标记；这一轮的消息不在内存窗口里、
 * 或这一轮没留下运行标记时为 -1。检查点边界是绝对下标，分页会话的消息下标要先换算。
 */
function findRoundRunMarkerIndex(
  session: Pick<ChatSession, 'messages' | 'messagePaging' | 'messageRunMarkers'>,
  checkpoint: ConversationCheckpoint,
  nextCheckpoint: LooseOptional<ConversationCheckpoint>
): number {
  const roundEnd = nextCheckpoint?.captureMessageCount ?? Number.POSITIVE_INFINITY
  const messageIndexById = new Map(session.messages.map((message, index) => [message.id, index]))
  for (let index = session.messageRunMarkers.length - 1; index >= 0; index -= 1) {
    const messageIndex = messageIndexById.get(session.messageRunMarkers[index]!.messageId)
    if (isUndefined(messageIndex)) continue
    const absoluteIndex = resolveAbsoluteMessageIndex(session.messagePaging, messageIndex)
    if (absoluteIndex >= checkpoint.captureMessageCount && absoluteIndex < roundEnd) return index
  }
  return -1
}

const ObjectIdPattern = /^[0-9a-f]{40,64}$/u
const FileModePattern = /^[0-7]{6}$/u
const RunAttributionBases: ReadonlySet<string> = new Set<ProjectRunAttributionBasis>([
  'observed',
  'unwatched',
  'unknown',
])

/**
 * 落盘的改动归属记录是外来数据（可能被截断、来自别的版本）。缺席照旧是「早于改动归属的旧检查点」；
 * 其余读不懂的一律往安全的一边收：认不出的记录当作这一轮没有可撤回的改动，认不出的文件按混改算
 * ——绝不因为一份坏记录退回整根还原，把用户的改动一起撤掉。
 */
export function normalizeStoredCheckpointRunChanges(
  value: unknown
): ConversationCheckpointRunChanges | undefined {
  if (!isRecord(value)) return undefined
  if (value.status === 'pending') return { status: 'pending' }
  const files = value.status === 'captured' && isArray(value.files) ? value.files : []
  return {
    status: 'captured',
    capturedAt: isFiniteNumber(value.capturedAt) ? value.capturedAt : 0,
    basis:
      value.status === 'captured' && RunAttributionBases.has(String(value.basis))
        ? (value.basis as ProjectRunAttributionBasis)
        : 'unknown',
    files: files.flatMap((file) => {
      const normalized = normalizeStoredRunFile(file)
      return normalized ? [normalized] : []
    }),
  }
}

function normalizeStoredRunFile(value: unknown): Nullable<ConversationCheckpointRunFile> {
  if (!isRecord(value) || !isNonBlankString(value.root) || !isNonBlankString(value.path))
    return null
  const before = readStoredTreeEntry(value.before)
  const after = readStoredTreeEntry(value.after)
  const intact = isNotUndefined(before) && isNotUndefined(after)
  return {
    root: value.root,
    path: value.path,
    attribution: intact && value.attribution === 'agent' ? 'agent' : 'mixed',
    before: toNullable(before),
    after: toNullable(after),
  }
}

/** 快照条目：null 表示那一边没有这个文件；形状不对为 undefined。 */
function readStoredTreeEntry(value: unknown): LooseOptional<ProjectCheckpointTreeEntry> {
  if (isNull(value)) return null
  if (
    !isRecord(value) ||
    !isNonBlankString(value.mode) ||
    !FileModePattern.test(value.mode) ||
    !isNonBlankString(value.oid) ||
    !ObjectIdPattern.test(value.oid)
  )
    return undefined
  return { mode: value.mode, oid: value.oid }
}
