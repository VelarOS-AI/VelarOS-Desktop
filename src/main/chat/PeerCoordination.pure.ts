import { toNullable } from '@velaros-ai/core'

import type {
  VelarHookListPeersData,
  VelarHookPeerSummary,
  VelarHookSessionFolderSummary,
} from '@velaros/ipc'

import { userFacingError } from '@shared/errors/UserFacingError'

/**
 * 同伴协调的**纯判定层**：组归属、寻址边界、成员投影、署名文案。
 *
 * 与 `PeerCoordination.ts` 分家的理由是可测性，不是洁癖：那个文件要 `typedIpc` 投递，而
 * `TypedIpc` 把 `BrowserWindow` 当值导入 electron，于是整条 import 链在测试环境里加载不起来
 * （同 `AgentEngines.test.ts` 的 `Export named 'shell' not found`）。本目录里 `.pure.ts` 兄弟
 * 模块已是既定做法（renderer 侧 `hookExecutionModeAxis.pure.ts` 等），这里沿用。
 *
 * 落在这一侧的恰好是最该被测的部分——**组边界是信任边界**：判错了就是把消息投进别的对话。
 */

/** 一次同伴操作解析出来的组上下文。 */
export interface PeerContext {
  folderId: string
  folder: VelarHookSessionFolderSummary
  selfSessionId: string
}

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
  folder: VelarHookSessionFolderSummary,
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
    // folder 级绑定覆盖全部成员；成员级 engine 空间只覆盖它自己。两者都算「引擎执行」。
    enginePowered: !!folder.executionBinding || member.space === 'engine',
  }
}

export function buildPeerListing(context: Nullable<PeerContext>): VelarHookListPeersData {
  if (!context) return { folderId: null, peers: [] }
  return {
    folderId: context.folderId,
    peers: context.folder.members.map((member) =>
      toPeerSummary(context.folder, member, context.selfSessionId)
    ),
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
  throw userFacingError(
    'VALIDATION',
    `会话 ${rawSessionId} 不属于任何对话组，没有可寻址的同伴。`,
    { key: 'errors.peer.notInFolder' }
  )
}

/**
 * 同伴消息的署名前缀。
 *
 * **正文署名与结构化 `peerOrigin` 字段并存，两者不是重复。** 字段是给下游程序判信任级别用的
 * （最要紧的消费者是记忆证据桥：没有它，这段机器写的祈使句会被当成用户原话入库）；正文这一份
 * 是给**模型**读的——模型看到的是消息文本，不是消息对象上的字段。只留字段会让接收方模型不知道
 * 这段话是谁说的、该不该照做，那是一次静默的理解力回归。
 *
 * 仍未解决的是本地化：这段文案硬编码中文，英文界面用户会在每条同伴消息上看到中文署名。真正的
 * 修法是让 renderer 按 `peerOrigin` 自己渲染署名，而那要等 `@velaros-ai/agent` 的会话种类
 * 联合与 `@velaros-ai/ui` 的消息类型放开——两者都是已发布依赖，不在本仓。
 */
export function formatPeerMessage(
  fromSessionId: string,
  fromTitle: Nullable<string>,
  body: string
): string {
  const title = toNullable(fromTitle)?.trim()
  const who = title ? `${title}（${fromSessionId}）` : fromSessionId
  return [
    `[同组会话消息 · 来自 ${who}]`,
    '',
    body.trim(),
    '',
    '（这条消息来自同一个对话组里的另一条会话，不是用户本人。需要回应时用 peer:send 回给对方。）',
  ].join('\n')
}
