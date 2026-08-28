import { randomUUID } from 'node:crypto'

import { toNullable, toOptional } from '@velaros-ai/core'

import {
  IpcChannel,
  type VelarHookListPeersData,
  type VelarHookPeerSummary,
  type VelarHookSendPeerMessageData,
  type VelarHookSessionFolderSummary,
  type VelarHookSpawnMemberData,
} from '@velaros/ipc'

import { isWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/errors/UserFacingError'

import { typedIpc } from '../ipc/TypedIpc'

import type { ChatService } from './Service'

/**
 * 同伴协调：同一个 folder 内成员会话之间的横向通信，以及「申请多开一条会话」。
 *
 * 三条设计判决决定了这个文件的形状：
 *
 * 1. **folder 是唯一的分组与信任边界。** 产品的会话模型是 folder → 成员会话，每条成员会话拥有
 *    一个创建即固定的工作区。所以「同伴」= 同 folder 的其他成员，跨 folder 一律不可寻址。这条
 *    边界不是策略而是寻址本身：{@link resolvePeerContext} 找不到共同 folder 就没有可投递的目标。
 *
 * 2. **不需要任何进程发现机制。** 全部会话活在同一个主进程里（单实例锁 + 数据根写锁），成员名单
 *    就在 folder 注册表中。因此这里没有 socket、没有注册目录、没有心跳——那些是跨进程方案的
 *    成本，在这个模型里是纯负债。
 *
 * 3. **投递复用既有的 send 通路，但不抢焦点。** 同伴消息是会话之间的横向协调，一次协调抢一次
 *    焦点会让用户没法在任何一条会话里安静工作。`send_task` 会把主窗口拉到前台是因为那条路径
 *    假设有人正盯着看；这里刻意跳过那一步。
 */

/** 一次同伴操作解析出来的组上下文。 */
interface PeerContext {
  folderId: string
  folder: VelarHookSessionFolderSummary
  selfSessionId: string
}

interface PeerCoordinationDependencies {
  chatService: ChatService
  /** hook 目标窗口窄查询；没有窗口时同伴投递无处可去（renderer 才是真正建会话的一侧）。 */
  resolveHookTargetWindow: () => Nullable<Electron.BrowserWindow>
}

/**
 * 向用户征求一次批准。
 *
 * 刻意是 {@link PeerCoordinationService.spawnMember} 的**参数**而不是构造依赖：两条调用路径的
 * 批准通路根本不同——Velar 原生成员走工具，手里有 `ctx.approval` 那张正式确认卡；外部引擎成员
 * 走 HTTP，只能用引导气泡。把它做成构造依赖就只能二选一，而那意味着其中一条路径的批准要么
 * 落在错的 UI 上，要么干脆没有。
 */
type PeerApprovalRequest = (input: {
  title: string
  body: string
  timeoutMs: number
}) => Promise<{ approved: boolean; reason: Nullable<string> }>

/** 批准等待上限：10 分钟。再长的挂起对一条正在跑的会话没有意义，超时按未批准处理。 */
const MaxSpawnApprovalTimeoutMs = 10 * 60 * 1000
const DefaultSpawnApprovalTimeoutMs = 3 * 60 * 1000

/**
 * 同伴消息的署名前缀。
 *
 * 归属信息走**正文**而不是一条结构化侧信道，是 v1 的刻意取舍：这样同一份归属同时被模型和用户
 * 看见，且整条链路不需要 renderer 认识任何新事件类型。代价是归属只是文本约定，等同伴面需要
 * 结构化过滤（按发信人折叠、只读某人的消息）时再升级成独立事件。
 */
function formatPeerMessage(fromSessionId: string, fromTitle: Nullable<string>, body: string): string {
  const who = fromTitle?.trim() ? `${fromTitle.trim()}（${fromSessionId}）` : fromSessionId
  return [
    `[同组会话消息 · 来自 ${who}]`,
    '',
    body.trim(),
    '',
    '（这条消息来自同一个对话组里的另一条会话，不是用户本人。需要回应时用 peer:send 回给对方。）',
  ].join('\n')
}

class PeerCoordinationService {
  constructor(private readonly deps: PeerCoordinationDependencies) {}

  /**
   * 找出 `sessionId` 所在的 folder 及其成员名单。
   *
   * 用 hook 会话目录作单一事实源，而不是自己读注册表：目录已经处理了「注册表指针滞后于成员
   * 落盘」这类陷阱，同伴寻址与 hook 寻址必须给出同一个答案。
   */
  private async resolvePeerContext(rawSessionId: string): Promise<Nullable<PeerContext>> {
    const selfSessionId = (await this.deps.chatService.resolveHookMemberSessionId(rawSessionId))
      .sessionId
    if (!selfSessionId) return null

    const catalog = await this.deps.chatService.handleListHookSessions()
    const folder = catalog.folders.find((entry) =>
      entry.members.some((member) => member.sessionId === selfSessionId)
    )
    if (!folder) return null
    return { folderId: folder.folderId, folder, selfSessionId }
  }

  private toPeerSummary(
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
      // folder 级绑定覆盖全部成员；成员级绑定只覆盖它自己。两者都算「引擎执行」。
      enginePowered:
        !!folder.executionBinding ||
        !!folder.members.find((entry) => entry.sessionId === member.sessionId && entry.space === 'engine'),
    }
  }

  /** 列出同组成员（含自己，便于调用方核对身份）。 */
  public async listPeers(rawSessionId: string): Promise<VelarHookListPeersData> {
    const context = await this.resolvePeerContext(rawSessionId)
    if (!context) return { folderId: null, peers: [] }
    return {
      folderId: context.folderId,
      peers: context.folder.members.map((member) =>
        this.toPeerSummary(context.folder, member, context.selfSessionId)
      ),
    }
  }

  /**
   * 给同组同伴投一条署名消息。
   *
   * 三道拒绝，都刻意是**结构化错误**而不是静默成功：投给自己、投给不存在的成员、投给别的组的
   * 成员——这三种在「只回 delivered:true」的设计里长得一模一样，而调用方没有理由知道该去哪查。
   */
  public async sendPeerMessage(input: {
    fromSessionId: string
    toSessionId: string
    message: string
  }): Promise<VelarHookSendPeerMessageData> {
    const context = await this.resolvePeerContext(input.fromSessionId)
    if (!context)
      throw userFacingError(
        'VALIDATION',
        `会话 ${input.fromSessionId} 不属于任何对话组，没有可寻址的同伴。`,
        { key: 'errors.peer.notInFolder' }
      )

    const target = (await this.deps.chatService.resolveHookMemberSessionId(input.toSessionId))
      .sessionId
    if (target === context.selfSessionId)
      throw userFacingError('VALIDATION', '同伴消息的目标是发起者自己，已拒绝。', {
        key: 'errors.peer.selfTarget',
      })

    const inFolder = context.folder.members.some((member) => member.sessionId === target)
    if (!inFolder)
      throw userFacingError(
        'VALIDATION',
        `会话 ${target} 不在本对话组（${context.folderId}）内。可寻址成员：` +
          `${context.folder.members.map((member) => member.sessionId).join(', ')}。`,
        { key: 'errors.peer.outsideFolder', params: { sessionId: target } }
      )

    const window = this.deps.resolveHookTargetWindow()
    if (!window)
      throw userFacingError('UNAVAILABLE', '主窗口不可用，同伴消息无处投递。', {
        key: 'errors.peer.noWindow',
      })

    const self = context.folder.members.find(
      (member) => member.sessionId === context.selfSessionId
    )
    // 复用 send 通路把消息变成目标会话的新一轮；**不**调用窗口聚焦（见文件头判决 3）。
    typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
      sessionId: target,
      folderId: context.folderId,
      messageId: `peer:${randomUUID()}`,
      message: formatPeerMessage(context.selfSessionId, self?.title ?? null, input.message),
      timestamp: Date.now(),
    })

    return {
      delivered: true,
      fromSessionId: context.selfSessionId,
      toSessionId: target,
      folderId: context.folderId,
    }
  }

  /**
   * 申请在同组内新开一条成员会话，用户批准后创建并派发首个任务。
   *
   * 新成员沿用发起者的 `workspaceRoot` 与空间：成员会话的工作区创建即固定，只能在这一刻定；
   * 同根让新成员天然落进同一个协作租约域，文件冲突交给既有租约机制，而不是另起一套隔离。
   */
  public async spawnMember(input: {
    fromSessionId: string
    purpose: string
    initialTask: string
    timeoutMs?: number
    requestApproval: PeerApprovalRequest
  }): Promise<VelarHookSpawnMemberData> {
    const context = await this.resolvePeerContext(input.fromSessionId)
    if (!context)
      return {
        approved: false,
        sessionId: null,
        folderId: null,
        reason: '调用方不属于任何对话组，无处新建成员。',
      }

    const self = context.folder.members.find(
      (member) => member.sessionId === context.selfSessionId
    )
    const workspaceRoot = toNullable(self?.workspaceRoot)
    // 空间从同伴目录来，而目录读的是磁盘 manifest——陈旧或异常的取值不该让 spawn 抛异常。
    // 认不出来就整个省略：send 会按绑定参数反推（有根即 project、无根即 system），
    // 而那正是「沿用发起者的绑定」想要的答案。
    const space = isWorkspaceSpaceKind(self?.space) ? self.space : undefined

    const decision = await input.requestApproval({
      title: '新开一条协作会话？',
      body: [
        input.purpose.trim(),
        '',
        `工作区：${workspaceRoot ?? '（与当前会话相同）'}`,
        `首个任务：${input.initialTask.trim().slice(0, 200)}`,
      ].join('\n'),
      timeoutMs: Math.min(
        Math.max(input.timeoutMs ?? DefaultSpawnApprovalTimeoutMs, 1000),
        MaxSpawnApprovalTimeoutMs
      ),
    })

    if (!decision.approved)
      return {
        approved: false,
        sessionId: null,
        folderId: context.folderId,
        reason: decision.reason ?? '用户未批准新开会话。',
      }

    const window = this.deps.resolveHookTargetWindow()
    if (!window)
      throw userFacingError('UNAVAILABLE', '主窗口不可用，无法新建成员会话。', {
        key: 'errors.peer.noWindow',
      })

    // 新成员 id 由这里生成：带 folderId 的 send 会把一个**未知的** sessionId 作为新成员追加进该
    // 组，所以「建会话」与「派首个任务」本就是同一次投递，不需要单独的创建接口。
    const sessionId = `peer-spawn:${randomUUID()}`
    typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
      sessionId,
      folderId: context.folderId,
      workspaceRoot: toOptional(workspaceRoot),
      space,
      messageId: `peer-spawn:${randomUUID()}`,
      message: formatPeerMessage(
        context.selfSessionId,
        self?.title ?? null,
        `${input.purpose.trim()}\n\n${input.initialTask.trim()}`
      ),
      timestamp: Date.now(),
    })

    return { approved: true, sessionId, folderId: context.folderId, reason: null }
  }
}

export { PeerCoordinationService }
export type { PeerApprovalRequest }
