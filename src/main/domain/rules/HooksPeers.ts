import type {
  VelarHookListPeersData,
  VelarHookPeerSummary,
  VelarHookSessionFolderSummary,
} from '@velaros/ipc'

import { toNullable } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import type { PeerContext } from '../types/HooksTypes'

/**
 * 从会话目录里找出 `selfSessionId` 所在的组。
 *
 * 目录是单一事实源，而不是自己读注册表：它已经处理了「注册表指针滞后于成员落盘」这类陷阱，
 * 同伴寻址与 hook 寻址必须给出同一个答案。
 */
export function findPeerContext(
  folders: readonly VelarHookSessionFolderSummary[],
  selfSessionId: string
): Nullable<PeerContext> {
  if (!selfSessionId) return null
  const folder = folders.find((entry) =>
    entry.members.some((member) => member.sessionId === selfSessionId)
  )
  if (!folder) return null
  return { folderId: folder.folderId, folder, selfSessionId }
}

/** 单个成员在同伴表里的投影；对外只经 {@link buildPeerListing} 暴露。 */
function toPeerSummary(
  member: VelarHookSessionFolderSummary['members'][number],
  selfSessionId: string
): VelarHookPeerSummary {
  return {
    sessionId: member.sessionId,
    space: member.space,
    workspaceRoot: member.workspaceRoot,
    title: member.title,
    updatedAt: member.updatedAt,
    isSelf: member.sessionId === selfSessionId,
  }
}

/** 当前组成员的只读投影。 */
export function buildPeerListing(context: Nullable<PeerContext>): VelarHookListPeersData {
  if (!context) return { folderId: null, peers: [] }
  return {
    folderId: context.folderId,
    peers: context.folder.members.map((member) => toPeerSummary(member, context.selfSessionId)),
  }
}

/**
 * 校验 `targetSessionId` 是不是一个可投递的同伴，是就原样返回。
 *
 * 三道拒绝都刻意是**结构化错误**而不是静默成功：投给自己、投给别的组的成员、以及调用方
 * 自己不在任何组里——三者在「只回 delivered:true」的设计里长得一模一样，而调用方没有理由
 * 知道该去哪查。组边界这一道尤其不能省：它就是同伴通信的信任边界。
 */
export function resolvePeerTarget(input: {
  context: PeerContext
  targetSessionId: string
}): string {
  const { context, targetSessionId } = input
  if (targetSessionId === context.selfSessionId)
    throw userFacingError('VALIDATION', '同伴消息的目标是发起者自己，已拒绝。', {
      key: 'errors.peer.selfTarget',
    })

  const inFolder = context.folder.members.some((member) => member.sessionId === targetSessionId)
  if (!inFolder)
    throw userFacingError(
      'VALIDATION',
      `会话 ${targetSessionId} 不在本对话组（${context.folderId}）内。可寻址成员：` +
        `${context.folder.members.map((member) => member.sessionId).join(', ')}。`,
      { key: 'errors.peer.outsideFolder', params: { sessionId: targetSessionId } }
    )
  return targetSessionId
}

/** 调用方不在任何对话组里——没有可寻址的同伴，连边界都无从谈起。 */
export function throwNotInFolder(rawSessionId: string): never {
  throw userFacingError('VALIDATION', `会话 ${rawSessionId} 不属于任何对话组，没有可寻址的同伴。`, {
    key: 'errors.peer.notInFolder',
  })
}

/**
 * 正文署名与 peerOrigin 一起标识同伴来源。expectsAnswer：对方在等这一轮的回答（ask），
 * 这一轮说的话会原样交回去；否则是传话（tell），要回话自己用 velaros:sessions 的 tell。
 */
export function formatPeerMessage(
  fromSessionId: string,
  fromTitle: Nullable<string>,
  body: string,
  expectsAnswer = false
): string {
  const title = toNullable(fromTitle)?.trim()
  const who = title ? `${title}（${fromSessionId}）` : fromSessionId
  return [
    `[同组会话消息 · 来自 ${who}]`,
    '',
    body.trim(),
    '',
    expectsAnswer
      ? '（这是同一个对话里的另一个会话交来的活，不是用户本人说的。它在等你这一轮的回答：你这一轮说的话会原样交回给它，做完把结果说清楚。）'
      : '（这条消息来自同一个对话里的另一个会话，不是用户本人。要回话用 velaros:sessions 的 tell 回给它。）',
  ].join('\n')
}
