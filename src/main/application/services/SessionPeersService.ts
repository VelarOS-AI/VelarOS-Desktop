import { randomUUID } from 'node:crypto'

import type { VelarHookListSessionsData } from '@velaros/ipc'

import type { SessionsSpacePort } from '@velaros-ai/capabilities/sessions'
import type {
  SessionAnswer,
  SessionAskInput,
  SessionPeer,
  SessionTellInput,
  SessionTold,
} from '@velaros-ai/capabilities/sessions/contracts'
import { isEmpty, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import { userFacingError } from '@shared/UserFacingError'

import {
  findPeerContext,
  formatPeerMessage,
  resolvePeerTarget,
  throwPeerSourceMissing,
} from '../../domain/rules/HooksPeers'
import type { ConversationRunOutcome } from '../../domain/types/ConversationTypes'
import type { PeerContext } from '../../domain/types/HooksTypes'
import type { ConversationRuntimeApi } from '../runtime/ConversationRuntime'

/** 向可见目录中的现有会话投递消息；主进程接纳运行后完成回执。 */
export interface PeerTask {
  sessionId: string
  messageId: string
  message: string
  peerOrigin: { sessionId: string; title: Nullable<string> }
  queued?: boolean
  activate: false
}

interface SessionPeersOptions {
  /** 本机落盘的会话目录。 */
  catalog(): Promise<VelarHookListSessionsData>
  runtime: Pick<
    ConversationRuntimeApi,
    'taskBrief' | 'recentTasks' | 'isRunning' | 'subscribeRunOutcome' | 'subscribeRunSettled'
  >
  /** 把一条消息交给界面去投，主进程接下这一轮才回。 */
  deliver(task: PeerTask, signal: AbortSignal): Promise<void>
  guide(task: PeerTask, signal: AbortSignal): Promise<void>
}

/**
 * 本机会话通过 velaros:sessions 交活和传话，按真实会话 ID 寻址。
 *
 * ask 向已有会话提交任务并等待结果；目标正在运行时等待其结束，再投递本次任务。
 * 每个任务独立跟踪消息身份和取消状态，允许多个目标并发执行；
 * 两个会话互相等对方回答会成死结，交之前按「谁在等谁」查一遍，成环就不交。
 */
interface SessionPeersApi {
  /** 来源会话可访问的本机会话。 */
  list(fromSessionId: string): Promise<SessionPeer[]>
  /** 向指定会话提交任务，等待对应运行结果。 */
  ask(fromSessionId: string, request: SessionAskInput, signal: AbortSignal): Promise<SessionAnswer>
  /** 给指定会话的活动运行追加引导。 */
  tell(fromSessionId: string, request: SessionTellInput, signal: AbortSignal): Promise<SessionTold>
  /** 绑好问话会话的端口：交给这个会话这一轮的 velaros:sessions。 */
  forSession(sessionId: string): SessionsSpacePort
}

/** 交回的话最多这么长，留结尾：最后说的才是结论。 */
const AnswerMaxChars = 8_000
/** 刚要交上去，对方就被用户或别人占上了：等它空下来再试，最多几次。 */
const DeliveryAttempts = 3

export class SessionPeersService implements SessionPeersApi {
  /** 只串行化目标准入，不锁住其他会话或等待结果的过程。 */
  private readonly deliveries = createKeyedSerialQueue()

  /** 来源会话 → 每次 ask 的消息身份及其等待目标；同目标并发 ask 各自释放。 */
  private readonly waiting = new Map<string, Map<string, string>>()

  public constructor(private readonly options: SessionPeersOptions) {}

  public async list(fromSessionId: string): Promise<SessionPeer[]> {
    const catalog = await this.options.catalog()
    const context = findPeerContext(catalog, fromSessionId)
    const members = context?.sessions ?? []
    const visible = this.briefScope(catalog, fromSessionId)
    return Promise.all(
      members.map(async (member) => {
        const recentTasks = visible.has(member.sessionId)
          ? await this.options.runtime.recentTasks(member.sessionId)
          : []
        return {
          id: member.sessionId,
          title: member.title,
          running: this.options.runtime.isRunning(member.sessionId),
          self: member.sessionId === fromSessionId,
          recentTasks,
        }
      })
    )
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
    if (!to)
      throw userFacingError('VALIDATION', 'ask requires an existing peer session in to.', {
        key: 'errors.peer.askTarget',
      })
    const sessionId = resolvePeerTarget({ context, targetSessionId: to })
    const task = this.peerTask(context, sessionId, request.task, true)
    const waitingFor = this.waiting.get(fromSessionId) ?? new Map<string, string>()
    this.waiting.set(fromSessionId, waitingFor)
    waitingFor.set(task.messageId, task.sessionId)
    try {
      this.assertNoDeadlock(fromSessionId, task.sessionId)
      const outcome = await this.deliverAndWait(fromSessionId, task, signal)
      // 仅回显，不再启动来源会话的一轮，避免 ask 相互等待或重复执行。
      if (outcome.answer.trim()) {
        const peer = context.sessions.find((member) => member.sessionId === task.sessionId)
        await this.options.deliver(
          {
            sessionId: fromSessionId,
            messageId: `${task.messageId}:answer`,
            message: outcome.answer,
            peerOrigin: {
              sessionId: task.sessionId,
              title: toNullable(peer?.title),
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
    const task = this.peerTask(context, sessionId, request.message, false)
    signal.throwIfAborted()
    // 与父对子 send、用户引导一样，交给活动运行的 steer 队列。
    // 不注册运行结束后的 submit 回调，避免普通来信另开一轮。
    await this.options.guide(task, signal)
    return { session: sessionId, status: 'queued' }
  }

  public forSession(sessionId: string): SessionsSpacePort {
    return {
      list: () => this.list(sessionId),
      brief: async (to) => {
        const catalog = await this.options.catalog()
        const context = findPeerContext(catalog, sessionId)
        if (!context || !context.sessions.some((member) => member.sessionId === to)) return null
        if (!this.briefScope(catalog, sessionId).has(to)) return null
        return this.options.runtime.taskBrief(to)
      },
      ask: (input, signal) => this.ask(sessionId, input, signal),
      tell: (input, signal) => this.tell(sessionId, input, signal),
    }
  }

  private briefScope(catalog: VelarHookListSessionsData, fromSessionId: string) {
    // 现有寻址范围不变。任务摘要只共享给同文件夹成员和自身，不跨目录披露正文。
    const folder = catalog.folders.find((entry) =>
      entry.members.some((member) => member.sessionId === fromSessionId)
    )
    return new Set([fromSessionId, ...(folder?.members.map((member) => member.sessionId) ?? [])])
  }

  private async context(fromSessionId: string): Promise<PeerContext> {
    const context = findPeerContext(await this.options.catalog(), fromSessionId)
    if (!context) throwPeerSourceMissing()
    return context
  }

  private peerTask(
    context: PeerContext,
    sessionId: string,
    body: string,
    expectsAnswer: boolean
  ): PeerTask {
    const self = context.sessions.find((member) => member.sessionId === context.selfSessionId)
    const title = toNullable(self?.title)
    return {
      sessionId,
      messageId: `peer-${randomUUID()}`,
      message: formatPeerMessage(context.selfSessionId, title, body, expectsAnswer),
      peerOrigin: { sessionId: context.selfSessionId, title },
      activate: false,
    }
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
      const delivered = this.deliveries.run(task.sessionId, async () => {
        signal.throwIfAborted()
        if (this.options.runtime.isRunning(task.sessionId))
          await this.options.deliver({ ...task, queued: true }, signal)
        await this.deliver(fromSessionId, task, signal)
      })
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
      const context = await this.context(fromSessionId)
      signal.throwIfAborted()
      resolvePeerTarget({ context, targetSessionId: task.sessionId })
      this.assertNoDeadlock(fromSessionId, task.sessionId)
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
