import type { VelarHookListPeersData, VelarHookListSessionsData } from '@velaros/ipc'

import { toNullable } from '@velaros-ai/velaros/core'

import { PeerGuidanceFooter, PeerTaskFooter } from '@shared/conversation/ProductConversation'
import { userFacingError } from '@shared/UserFacingError'

import type { PeerContext } from '../types/HooksTypes'

/** 文件夹只组织展示；寻址使用同一目录中的全部实际会话。 */
export function findPeerContext(
  catalog: VelarHookListSessionsData,
  selfSessionId: string
): Nullable<PeerContext> {
  const sessions = [...catalog.sessions, ...catalog.folders.flatMap((folder) => folder.members)]
  return selfSessionId && sessions.some((session) => session.sessionId === selfSessionId)
    ? { selfSessionId, sessions }
    : null
}

/** 同伴目录仅交付真实身份、标题和更新时间。 */
export function buildPeerListing(context: Nullable<PeerContext>): VelarHookListPeersData {
  return {
    peers: (context?.sessions ?? []).map(({ sessionId, title, updatedAt }) => ({
      sessionId,
      title,
      updatedAt,
      isSelf: sessionId === context!.selfSessionId,
    })),
  }
}

/** 目标必须存在于当前目录，且不同于来源；目录的账号归属由宿主提供。 */
export function resolvePeerTarget(input: {
  context: PeerContext
  targetSessionId: string
}): string {
  const { context, targetSessionId } = input
  if (targetSessionId === context.selfSessionId)
    throw userFacingError('VALIDATION', '不能向发起会话自身投递同伴消息。', {
      key: 'errors.peer.selfTarget',
    })
  if (!context.sessions.some((session) => session.sessionId === targetSessionId))
    throw userFacingError('NOT_FOUND', '目标会话不在当前会话目录中。', {
      key: 'errors.peer.targetMissing',
    })
  return targetSessionId
}

/** 来源缺失时不能冒用其他会话身份。 */
export function throwPeerSourceMissing(): never {
  throw userFacingError('NOT_FOUND', '来源会话不在当前会话目录中。', {
    key: 'errors.peer.sourceMissing',
  })
}

/** 消息来源始终与用户输入区分；署名与 peerOrigin 使用相同的实际会话身份。 */
export function formatPeerMessage(
  fromSessionId: string,
  fromTitle: Nullable<string>,
  body: string,
  expectsAnswer = false
): string {
  const title = toNullable(fromTitle)?.trim()
  const who = title ? `${title}（${fromSessionId}）` : fromSessionId
  return [
    `[会话消息 · 来自 ${who}]`,
    '',
    body.trim(),
    '',
    expectsAnswer ? PeerTaskFooter : PeerGuidanceFooter,
  ].join('\n')
}
