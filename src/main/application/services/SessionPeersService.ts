import { randomUUID } from 'node:crypto'

import type { DesktopCapabilityScope, VelarHookListSessionsData } from '@velaros/ipc'

import { isEmpty, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { SessionsSpacePort } from '@velaros-ai/velaros/sessions'
import type {
  SessionAnswer,
  SessionAskInput,
  SessionPeer,
  SessionTellInput,
  SessionTold,
  SessionWorkspace,
} from '@velaros-ai/velaros/sessions/contracts'

import { userFacingError } from '@shared/UserFacingError'

import {
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
  throwNotInFolder,
} from '../../domain/rules/HooksPeers'
import type { ConversationRunOutcome } from '../../domain/types/ConversationTypes'
import type { PeerContext } from '../../domain/types/HooksTypes'
import type { ConversationRuntimeApi } from '../runtime/ConversationRuntime'

/** 交给界面去投的一条同伴消息：新成员由界面建进对话，不切过去；主进程接下这一轮才算交上。 */
export interface PeerTask {
  sessionId: string
  folderId: string
  space?: DesktopCapabilityScope
  workspaceRoot?: string
  browserSiteUrl?: string
  messageId: string
  message: string
  peerOrigin: { sessionId: string; title: Nullable<string>; folderId: string }
  queued?: boolean
  activate: false
}

interface SessionPeersOptions {
  /** 会话目录：对话与它的成员（界面落盘的那份）。 */
  catalog(): Promise<VelarHookListSessionsData>
  runtime: Pick<ConversationRuntimeApi, 'isRunning' | 'subscribeRunOutcome' | 'subscribeRunSettled'>
  /** 把一条消息交给界面去投，主进程接下这一轮才回。 */
  deliver(task: PeerTask, signal: AbortSignal): Promise<void>
  guide(task: PeerTask, signal: AbortSignal): Promise<void>
  /** 浏览器会话眼下所在的站点。 */
  browserSite(sessionId: string): Nullable<string>
}

/**
 * 同一个对话里的会话互相交活、传话：模型经 velaros:sessions 调，这里做。
 *
 * 每个会话有自己的工作区与能力：浏览器会话用内置浏览器，项目会话在它的项目里。ask 把活交过去（或者在同一个对话里
 * 新开一个会话接手），等它这一轮做完，把它说的话交回来；几件可以同时交。对方正在跑就等它跑完再交；
 * 两个会话互相等对方回答会成死结，交之前按「谁在等谁」查一遍，成环就不交。
 */
interface SessionPeersApi {
  /** 问话的会话眼里的同组会话。 */
  list(fromSessionId: string): Promise<SessionPeer[]>
  /** 交一件事给同组的会话（或新开一个），等它这一轮做完，回它说的话。 */
  ask(fromSessionId: string, request: SessionAskInput, signal: AbortSignal): Promise<SessionAnswer>
  /** 给同组的会话传一句话，不等它做完。 */
  tell(fromSessionId: string, request: SessionTellInput, signal: AbortSignal): Promise<SessionTold>
  /** 绑好问话会话的端口：交给这个会话这一轮的 velaros:sessions。 */
  forSession(sessionId: string): SessionsSpacePort
}

/** 交回的话最多这么长，留结尾：最后说的才是结论。 */
const AnswerMaxChars = 8_000
/** 刚要交上去，对方就被用户或别人占上了：等它空下来再试，最多几次。 */
const DeliveryAttempts = 3

export class SessionPeersService implements SessionPeersApi {
  /** 来源会话 → 每次 ask 的消息身份及其等待目标；同目标并发 ask 各自释放。 */
  private readonly waiting = new Map<string, Map<string, string>>()

  public constructor(private readonly options: SessionPeersOptions) {}

  public async list(fromSessionId: string): Promise<SessionPeer[]> {
    const context = await this.context(fromSessionId)
    return context.folder.members.map((member) => ({
      id: member.sessionId,
      workspace: workspaceOf(member.space),
      title: member.title,
      root: member.workspaceRoot,
      site: member.space === 'browser' ? this.options.browserSite(member.sessionId) : null,
      running: this.options.runtime.isRunning(member.sessionId),
      self: member.sessionId === fromSessionId,
    }))
  }

  public async ask(
    fromSessionId: string,
    request: SessionAskInput,
    signal: AbortSignal
  ): Promise<SessionAnswer> {
    signal.throwIfAborted()
    const context = await this.context(fromSessionId)
    signal.throwIfAborted()
    const to = request.to?.trim()
    const target = to
      ? { sessionId: resolvePeerTarget({ context, targetSessionId: to }) }
      : newMember(request)
    const task = this.peerTask(context, target, request.task, true)
    const waitingFor = this.waiting.get(fromSessionId) ?? new Map<string, string>()
    this.waiting.set(fromSessionId, waitingFor)
    waitingFor.set(task.messageId, task.sessionId)
    try {
      const outcome = await this.deliverAndWait(fromSessionId, task, signal)
      // 仅回显，不再启动来源会话的一轮，避免 ask 相互等待或重复执行。
      if (outcome.answer.trim()) {
        const peer = context.folder.members.find((member) => member.sessionId === task.sessionId)
        await this.options.deliver(
          {
            sessionId: fromSessionId,
            folderId: context.folderId,
            messageId: `${task.messageId}:answer`,
            message: outcome.answer,
            peerOrigin: {
              sessionId: task.sessionId,
              title: toNullable(peer?.title),
              folderId: context.folderId,
            },
            queued: true,
            activate: false,
          },
          signal
        )
      }
      return {
        session: task.sessionId,
        status: outcome.status,
        answer:
          outcome.answer.length > AnswerMaxChars
            ? `…${outcome.answer.slice(-AnswerMaxChars)}`
            : outcome.answer,
        reason: outcome.reason,
      }
    } finally {
      waitingFor.delete(task.messageId)
      if (waitingFor.size === 0) this.waiting.delete(fromSessionId)
    }
  }

  public async tell(
    fromSessionId: string,
    request: SessionTellInput,
    signal: AbortSignal
  ): Promise<SessionTold> {
    signal.throwIfAborted()
    const context = await this.context(fromSessionId)
    signal.throwIfAborted()
    const sessionId = resolvePeerTarget({ context, targetSessionId: request.to.trim() })
    const task = this.peerTask(context, { sessionId }, request.message, false)
    signal.throwIfAborted()
    // 与父对子 send、用户引导一样，交给活动运行的 steer 队列。
    // 不注册运行结束后的 submit 回调，避免普通来信另开一轮。
    await this.options.guide(task, signal)
    return { session: sessionId, status: 'queued' }
  }

  public forSession(sessionId: string): SessionsSpacePort {
    return {
      list: () => this.list(sessionId),
      ask: (input, signal) => this.ask(sessionId, input, signal),
      tell: (input, signal) => this.tell(sessionId, input, signal),
    }
  }

  private async context(fromSessionId: string): Promise<PeerContext> {
    const context = findPeerContext((await this.options.catalog()).folders, fromSessionId)
    if (!context) throwNotInFolder(fromSessionId)
    return context
  }

  private peerTask(
    context: PeerContext,
    target: Pick<PeerTask, 'sessionId' | 'space' | 'workspaceRoot' | 'browserSiteUrl'>,
    body: string,
    expectsAnswer: boolean
  ): PeerTask {
    const self = context.folder.members.find((member) => member.sessionId === context.selfSessionId)
    const title = toNullable(self?.title)
    const task: PeerTask = {
      sessionId: target.sessionId,
      folderId: context.folderId,
      messageId: `peer-${randomUUID()}`,
      message: formatPeerMessage(context.selfSessionId, title, body, expectsAnswer),
      peerOrigin: { sessionId: context.selfSessionId, title, folderId: context.folderId },
      activate: false,
    }
    if (target.space) task.space = target.space
    if (target.workspaceRoot) task.workspaceRoot = target.workspaceRoot
    if (target.browserSiteUrl) task.browserSiteUrl = target.browserSiteUrl
    return task
  }

  /** 交上去并等这一条消息的那一轮收场；先订阅再交，跑得再快也漏不掉。 */
  private async deliverAndWait(
    fromSessionId: string,
    task: PeerTask,
    signal: AbortSignal
  ): Promise<ConversationRunOutcome> {
    signal.throwIfAborted()
    const outcome = Promise.withResolvers<ConversationRunOutcome>()
    const cancelled = Promise.withResolvers<never>()
    const off = this.options.runtime.subscribeRunOutcome((result) => {
      if (result.sessionId === task.sessionId && result.messageId === task.messageId)
        outcome.resolve(result)
    })
    const abort = (): void => cancelled.reject(AppError.from(signal.reason))
    signal.addEventListener('abort', abort, { once: true })
    try {
      // 投递与结局同时观察；取消不能把迟到的投递拒绝留成未处理错误。
      const delivered = (async (): Promise<void> => {
        signal.throwIfAborted()
        if (this.options.runtime.isRunning(task.sessionId))
          await this.options.deliver({ ...task, queued: true }, signal)
        await this.deliver(fromSessionId, task, signal)
      })()
      const [, result] = await Promise.race([
        Promise.all([delivered, outcome.promise]),
        cancelled.promise,
      ])
      return result
    } finally {
      off()
      signal.removeEventListener('abort', abort)
    }
  }

  /** 交上去：对方在跑就等它空下来；刚要交就被占上了，再等再试。 */
  private async deliver(fromSessionId: string, task: PeerTask, signal: AbortSignal): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      signal.throwIfAborted()
      this.assertNoDeadlock(fromSessionId, task.sessionId)
      await this.untilIdle(task.sessionId, signal)
      signal.throwIfAborted()
      try {
        await this.options.deliver(task, signal)
        return
      } catch (error) {
        signal.throwIfAborted()
        if (attempt >= DeliveryAttempts || !this.options.runtime.isRunning(task.sessionId))
          throw error
      }
    }
  }

  /** 对方在跑就等它这一轮收场。 */
  private async untilIdle(sessionId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    while (this.options.runtime.isRunning(sessionId)) {
      signal.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        const settle = (): void => {
          off()
          signal.removeEventListener('abort', abort)
        }
        const off = this.options.runtime.subscribeRunSettled((settled) => {
          if (settled !== sessionId) return
          settle()
          resolve()
        })
        const abort = (): void => {
          settle()
          reject(AppError.from(signal.reason))
        }
        signal.addEventListener('abort', abort, { once: true })
      })
    }
  }

  /** 顺着「谁在等谁」往下找：会绕回问话的一方，交过去就是互相等，谁也等不到。 */
  private assertNoDeadlock(fromSessionId: string, targetSessionId: string): void {
    const seen = new Set<string>()
    const pending = [targetSessionId]
    while (!isEmpty(pending)) {
      const current = pending.pop()!
      if (current === fromSessionId)
        throw userFacingError(
          'CONFLICT',
          `会话 ${targetSessionId} 正在（直接或间接）等你的回答，再交活给它就是互相等：先把你手上的做完再说。`,
          { key: 'errors.peer.deadlock', params: { sessionId: targetSessionId } }
        )
      if (seen.has(current)) continue
      seen.add(current)
      for (const next of this.waiting.get(current)?.values() ?? []) pending.push(next)
    }
  }
}

/** 同组成员的工作区；认不出的当系统。 */
function workspaceOf(space: Nullable<string>): SessionWorkspace {
  return space === 'project' || space === 'browser' ? space : 'system'
}

/** 在同一个对话里新开一个会话接手：id 跟界面的会话 id 同一个样子（它也是目录名）。 */
function newMember(
  request: SessionAskInput
): Pick<PeerTask, 'sessionId' | 'space' | 'workspaceRoot' | 'browserSiteUrl'> {
  const workspace = request.workspace
  if (!workspace)
    throw userFacingError(
      'VALIDATION',
      'ask 要么给 to（list() 里的会话 id），要么给 workspace（project / system / browser）新开一个会话。',
      { key: 'errors.peer.askTarget' }
    )
  const member: Pick<PeerTask, 'sessionId' | 'space' | 'workspaceRoot' | 'browserSiteUrl'> = {
    sessionId: `session-${Date.now()}-p${randomUUID().slice(0, 8)}`,
    space: workspace,
  }
  const root = request.root?.trim()
  const site = request.site?.trim()
  if (workspace === 'project') {
    if (!root)
      throw userFacingError('VALIDATION', '新开项目会话要给 root：项目目录的绝对路径。', {
        key: 'errors.peer.projectRoot',
      })
    member.workspaceRoot = root
  }
  if (workspace === 'browser' && site) member.browserSiteUrl = site
  return member
}

/** 新会话创建前复用宿主确认；已有会话通信不重复申请工作区权限。 */
export function confirmSessionCreation(
  sessions: SessionsSpacePort,
  confirm: (input: SessionAskInput, signal: AbortSignal) => Promise<void>
): SessionsSpacePort {
  return {
    list: () => sessions.list(),
    tell: (input, signal) => sessions.tell(input, signal),
    ask: async (input, signal) => {
      if (!input.to?.trim()) {
        await confirm(input, signal)
        signal.throwIfAborted()
      }
      return sessions.ask(input, signal)
    },
  }
}
