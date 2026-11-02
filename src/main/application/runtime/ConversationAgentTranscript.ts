import type { ActRunEvent } from '@velaros-ai/agent'
import { isPlainObject, isString, Log } from '@velaros-ai/core'
import type { ActTurnTrace } from '@velaros-ai/velaros/contracts'

import type { ConversationAgentProjection } from '../../../shared/conversation/ConversationAgent'

import { ConversationScriptBoard } from './ConversationScripts'
import { ConversationTextBoard } from './ConversationText'
import { ConversationThinkingBoard } from './ConversationThinking'

type Activity = NonNullable<ConversationAgentProjection['activity']>

/** 子会话使用主会话的脚本卡投影，按回合保存完整过程，重读只替换已有快照。 */
export class ConversationAgentTranscript {
  public phase: ConversationAgentProjection['phase'] = 'requesting-model'
  private readonly items = new Map<string, Activity[number]>()
  /** 回合的原始时间；0 表示历史未提供时间，不能冒充本次活动。 */
  private readonly turnTimes = new Map<string, number>()
  private turnId?: string
  private readonly replies = new Map<string, string>()
  private preview = ''
  private readonly board = new ConversationScriptBoard((payload) => {
    this.update({ kind: 'conversation-script', payload })
  })
  private readonly text = new ConversationTextBoard((payload) =>
    this.update({ kind: 'conversation-text', payload })
  )
  private readonly thinking = new ConversationThinkingBoard((payload) =>
    this.update({ kind: 'conversation-thinking', payload })
  )

  public constructor(private readonly onChange: () => void = () => {}) {}

  public live(event: ActRunEvent): void {
    if (event.type === 'interaction') {
      const turnId = this.turnId ?? `conversation:communication:${event.runId}`
      if (!this.turnTimes.has(turnId)) this.turnTimes.set(turnId, Date.now())
      this.update({
        kind: 'conversation-text',
        payload: {
          id: `conversation:communication:${event.request.id}`,
          runId: event.runId,
          turnId,
          phase: 'accepted',
          text: event.request.message,
        },
      })
    }
    const previousPhase = this.phase
    if (event.type === 'state') {
      if (event.status === 'thinking') this.phase = 'researching'
      if (event.status === 'executing') this.phase = 'executing'
      if (event.status === 'completed') this.phase = 'synthesizing'
    }
    if (event.type === 'text') this.phase = 'synthesizing'
    if (event.type === 'verification') this.phase = 'verifying'
    if (event.type === 'throttled') this.phase = 'requesting-model'
    if (event.type === 'answer') this.phase = 'executing'
    if (this.phase !== previousPhase) this.onChange()
    if (event.type !== 'reasoning') this.thinking.flush()
    if (event.type !== 'text') this.text.flush()
    if (event.type === 'turn') {
      this.turnId = event.turnId
      if (!this.turnTimes.has(event.turnId)) this.turnTimes.set(event.turnId, Date.now())
      this.preview = ''
    }
    const turnId = this.turnId
    if (!turnId) return
    if (event.type === 'program') this.board.program(turnId, event)
    if (event.type === 'reasoning') this.thinking.append(turnId, event.runId, event.text)
    const payload = { id: `conversation:${event.runId}:${turnId}`, runId: event.runId, turnId }
    if (event.type === 'text') {
      this.preview += event.text
      this.text.preview({ ...payload, phase: 'preview', text: this.preview })
    }
    if (event.type === 'accepted') {
      this.board.accept(event.turnId)
      this.text.settle({ ...payload, phase: 'accepted', text: event.text })
    }
    if (event.type === 'rejected') {
      this.thinking.reject(turnId)
      this.board.reject(turnId)
      this.text.settle({ ...payload, phase: 'rejected', text: '' })
    }
    if (event.type === 'error') this.text.settle({ ...payload, phase: 'rejected', text: '' })
  }

  public trace(trace: ActTurnTrace): void {
    const timestamp = Date.parse(trace.request.createdAt ?? '')
    this.turnTimes.set(
      trace.turnId,
      Number.isFinite(timestamp) ? timestamp : (this.turnTimes.get(trace.turnId) ?? 0)
    )
    for (const record of trace.records) {
      if (record.title !== 'act:event' || record.truncated || !record.body) continue
      try {
        const value: unknown = JSON.parse(record.body)
        if (
          isPlainObject(value) &&
          value.type === 'interaction' &&
          isString(value.runId) &&
          isPlainObject(value.request) &&
          isString(value.request.id) &&
          isString(value.request.message)
        )
          this.update({
            kind: 'conversation-text',
            payload: {
              id: `conversation:communication:${value.request.id}`,
              runId: value.runId,
              turnId: trace.turnId,
              phase: 'accepted',
              text: value.request.message,
            },
          })
      } catch (error) {
        Log.tag('ConversationAgentTranscript').debug('通信记录无法解析', { error })
      }
    }
    const text = acceptedText(trace)
    if (text)
      this.update({
        kind: 'conversation-text',
        payload: {
          id: `conversation:${trace.runId}:${trace.turnId}`,
          runId: trace.runId,
          turnId: trace.turnId,
          phase: 'accepted',
          text,
        },
      })
    this.board.trace(trace)
    for (const [id, reply] of this.replies) this.reply(id, reply)
  }

  /** 父任务回复单独成块，不覆盖子任务正式输出。 */
  public reply(id: string, text: string): void {
    this.replies.set(id, text)
    const question = this.items.get(`conversation:communication:${id}`)
    if (!question || question.kind !== 'conversation-text') return
    this.update({
      kind: 'conversation-text',
      payload: { ...question.payload, id: `conversation:communication:reply:${id}`, text },
    })
  }

  public snapshot(): Activity {
    return [...this.items.values()].map((item) => ({
      ...item,
      timestamp: this.turnTimes.get(item.payload.turnId) ?? 0,
    }))
  }

  public settle(): void {
    this.thinking.flush()
    this.text.flush()
    this.board.settle()
    for (const item of this.items.values())
      if (item.kind === 'conversation-text' && item.payload.phase === 'preview')
        this.text.settle({ ...item.payload, phase: 'rejected', text: '' })
  }

  private update(item: Activity[number]): void {
    this.items.set(item.payload.id, item)
    this.onChange()
  }
}

function acceptedText(trace: ActTurnTrace): string {
  // 只展示正式接纳的正文；response 是工具协议原文，不能当成用户可见回答。
  for (const record of trace.records) {
    if (record.title !== 'act:event' || record.truncated || !record.body) continue
    try {
      const value: unknown = JSON.parse(record.body)
      if (isPlainObject(value) && value.type === 'accepted' && isString(value.text))
        return value.text
    } catch (error) {
      Log.tag('ConversationAgentTranscript').debug('子任务事件无法解析，保留其他执行记录', {
        error,
      })
    }
  }
  return ''
}
