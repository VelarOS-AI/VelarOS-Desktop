import type { ActRunEvent, AgentJob } from '@velaros-ai/velaros/agent'
import type { ActAgentSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'
import { isNull, isPlainObject, isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  type ConversationAgentProjection,
  type ConversationAgentStatus,
  ConversationAgentTextMaxChars,
} from '../../../shared/conversation/ConversationAgent'
import type { ConversationWorkspaceHandle } from '../../domain/types/ConversationTypes'

import { ConversationAgentTranscript } from './ConversationAgentTranscript'

const StatusBySummary = {
  running: 'running',
  waiting: 'awaiting_input',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'aborted',
  interrupted: 'aborted',
} as const satisfies Record<ActAgentSummary['status'], ConversationAgentStatus>

type AgentContent = Omit<ConversationAgentProjection, 'startedAt' | 'updatedAt'>
type AgentContentUpdate = Omit<AgentContent, 'phase' | 'activity'> &
  Partial<Pick<AgentContent, 'activity'>>

interface AgentThread {
  /** 上次发出的内容（不含时刻），内容不变不重复发。 */
  content: AgentContent
  /** 第一次发出的时刻。 */
  startedAt: number
  /** 所在回合：还在跑的线程靠它定时重读。 */
  turnId: string
  sessionId: string
  transcript: ConversationAgentTranscript
  settled: boolean
  after: number
}

/**
 * 一次运行里子 Agent 线程的账。回合追踪里每次派发或续跑一个线程，身份是「执行 · 子任务 · 这段执行里第几次」，
 * 挂在派发它的那张脚本卡后面；运行期间定时重读执行中的回合与还有子任务在跑的回合，线程就从运行中走到收束。
 * 运行收尾时还没收束的线程不会再有消息，按中断收掉。每个线程只在内容变化时发出。
 */
export class ConversationAgentBoard {
  private readonly threads = new Map<string, AgentThread>()
  private readonly transcripts = new Map<string, ConversationAgentTranscript>()
  /** 只覆盖同步历史回放；等待下一页时，真实 live 事件仍立即发布。 */
  private readonly replies = new Map<string, Map<string, string>>()
  private replaying = false

  public constructor(
    private readonly emit: (projection: ConversationAgentProjection) => void,
    private readonly model: () => string | undefined = () => undefined,
    private readonly personName: (profile: string) => Nullable<string> = () => null
  ) {}

  public live(job: Readonly<AgentJob>, event: ActRunEvent): void {
    this.transcript(job.sessionId).live(event)
  }

  private transcript(sessionId: string): ConversationAgentTranscript {
    let transcript = this.transcripts.get(sessionId)
    if (!transcript) {
      transcript = new ConversationAgentTranscript(() => {
        if (this.replaying) return
        for (const thread of this.threads.values())
          if (thread.sessionId === sessionId && !thread.settled)
            this.publish(
              thread.turnId,
              { ...thread.content, activity: transcript!.snapshot() },
              sessionId
            )
      })
      this.transcripts.set(sessionId, transcript)
    }
    return transcript
  }

  /** anchorOf 给出这段执行对应的脚本卡。 */
  public trace(trace: ActTurnTrace, anchorOf: (executionId: string) => Nullable<string>): void {
    for (const invocation of trace.invocations) {
      const call = invocation.summary
      if (
        call.moduleId !== 'velaros:agents' ||
        call.operation !== 'reply' ||
        call.status !== 'succeeded' ||
        call.inputTruncated
      )
        continue
      try {
        const input: unknown = JSON.parse(call.input)
        if (!isPlainObject(input) || !isString(input.id) || !isString(input.requestId)) continue
        const value = isString(input.value)
          ? input.value
          : isPlainObject(input.value) &&
              isString(input.value.text) &&
              Object.keys(input.value).length === 1
            ? input.value.text
            : JSON.stringify(input.value)
        if (!value) continue
        const replies = this.replies.get(input.id) ?? new Map<string, string>()
        replies.set(input.requestId, value)
        this.replies.set(input.id, replies)
        for (const thread of this.threads.values())
          if (thread.content.agentId === input.id) thread.transcript.reply(input.requestId, value)
      } catch (error) {
        Log.tag('ConversationAgents').debug('无法恢复父任务回复', { error })
      }
    }
    const seen = new Map<string, number>()
    for (const agent of trace.agents) {
      const personName = this.personName(agent.profile)
      const key = `${agent.executionId}:${agent.id}`
      const count = seen.get(key) ?? 0
      seen.set(key, count + 1)
      this.publish(
        trace.turnId,
        {
          id: `conversation:agent:${key}:${count}`,
          agentId: agent.id,
          anchorId: anchorOf(agent.executionId),
          ...(agent.title ? { title: agent.title } : {}),
          task: agent.task.slice(0, ConversationAgentTextMaxChars),
          profile: agent.profile,
          ...(personName ? { personName } : {}),
          status: StatusBySummary[agent.status],
          answer: agent.answer.slice(0, ConversationAgentTextMaxChars),
          error: agent.error,
        },
        agent.sessionId,
        agent.startedAt
      )
    }
  }

  /** 只读已登记的子会话；关闭后仍读最后一次持久结果，不丢执行卡和正文。 */
  public async refresh(read: ConversationWorkspaceHandle['trace']): Promise<void> {
    for (const thread of this.threads.values()) {
      if (thread.settled) continue
      let after = thread.after
      let latest = after
      let pending = Number.MAX_SAFE_INTEGER
      try {
        for (;;) {
          const page = await read({
            sessionId: thread.sessionId,
            after,
            limit: 32,
            fullContent: true,
            activityLimit: 1,
          })
          this.replaying = true
          try {
            for (const trace of page.turns) {
              thread.transcript.trace(trace)
              for (const [id, reply] of this.replies.get(thread.content.agentId ?? '') ?? [])
                thread.transcript.reply(id, reply)
              latest = Math.max(latest, trace.request.sequence - 1)
              if (
                trace.executions.some(
                  (execution) => execution.status === 'queued' || execution.status === 'running'
                )
              )
                pending = Math.min(pending, trace.request.sequence - 1)
            }
            if (isNull(page.nextAfter) && !isActive(thread.content.status))
              thread.transcript.settle()
          } finally {
            this.replaying = false
          }
          if (isNull(page.nextAfter)) break
          if (page.nextAfter <= after)
            throw new AppError('PROTOCOL', 'Child transcript pagination did not advance')
          after = page.nextAfter
        }
      } finally {
        // 一次恢复只发最终快照；后续页读取失败或被取消，已经读到的内容也不能丢失。
        this.publish(
          thread.turnId,
          { ...thread.content, activity: thread.transcript.snapshot() },
          thread.sessionId
        )
      }
      // 读取与发布都成功后才推进；下发失败仍可重读，不能把未交付的终态当作已收束。
      thread.settled = !isActive(thread.content.status)
      thread.after = Math.min(latest, pending)
    }
  }

  /**
   * 还有线程在跑的回合。子任务在后台跑，父任务可能早已进了后面的回合：定时重读这些回合，子任务跑完时
   * 线程跟着收束，不用等到运行收尾。
   */
  public pendingTurns(): string[] {
    const turns = new Set<string>()
    for (const { content, turnId } of this.threads.values())
      if (isActive(content.status)) turns.add(turnId)
    return [...turns]
  }

  /** 运行结束：还没收束的子任务随运行一起收掉，不会再有结果。 */
  public settle(): void {
    for (const transcript of this.transcripts.values()) transcript.settle()
    for (const { content, turnId } of this.threads.values())
      if (isActive(content.status)) this.publish(turnId, { ...content, status: 'aborted' })
  }

  private publish(
    turnId: string,
    content: AgentContentUpdate,
    sessionId?: string,
    phaseStartedAt?: number
  ): void {
    const current = this.threads.get(content.id)
    const childSessionId = sessionId ?? current!.sessionId
    const transcript = this.transcript(childSessionId)
    const nextContent = {
      ...content,
      title: content.title ?? current?.content.title,
      task: content.task || current?.content.task || '',
      answer: content.answer || current?.content.answer || '',
      model: current?.content.model ?? content.model ?? this.model(),
      phase: transcript.phase,
      activity: content.activity ?? transcript.snapshot(),
    }
    const startedAt = phaseStartedAt ?? current?.startedAt ?? Date.now()
    if (
      current &&
      current.startedAt === startedAt &&
      JSON.stringify(current.content) === JSON.stringify(nextContent)
    )
      return
    // 下发成功才登记已交付内容；否则相同快照必须允许重试。
    this.emit({ ...nextContent, startedAt, updatedAt: Date.now() })
    if (current) Object.assign(current, { content: nextContent, turnId, startedAt })
    else
      this.threads.set(content.id, {
        content: nextContent,
        startedAt,
        turnId,
        sessionId: childSessionId,
        transcript,
        settled: false,
        after: 0,
      })
  }
}

function isActive(status: ConversationAgentStatus): boolean {
  return status === 'running' || status === 'awaiting_input'
}
