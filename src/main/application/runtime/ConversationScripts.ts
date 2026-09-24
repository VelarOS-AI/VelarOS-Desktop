import { isNull } from '@velaros-ai/core'
import type { ActExecutionSummary, ActTurnTrace } from '@velaros-ai/velaros/contracts'

import {
  type ConversationScriptProjection,
  ConversationScriptSourceMaxChars,
} from '../../../shared/conversation/ConversationScript'
import type { ConversationSessionEvent } from '../../domain/types/ConversationTypes'

type ProgramEvent = Extract<ConversationSessionEvent, { type: 'program' }>

interface ScriptCard {
  projection: ConversationScriptProjection
  /** program 事件逐字累积的源码。 */
  body: string
  /** 上次发出的内容指纹，内容不变不重复发。 */
  delivered: string
}

/**
 * 一次运行里脚本卡的账。program 事件在模型写 execute 声明时建卡、收源码；回合追踪的执行摘要按
 * 「本回合第几段 execute」对上卡片，补上状态、调用与失败原因。协议没通过的回合撤掉它写的卡；
 * 运行收尾时仍没有结局的卡不会再有消息，按取消收掉。每张卡只在内容变化时发出。
 */
export class ConversationScriptBoard {
  private readonly cards = new Map<string, ScriptCard>()
  /** 每个回合按出现顺序排的卡片 id，第 n 张对应这一回合执行摘要的 position n。 */
  private readonly turns = new Map<string, string[]>()

  public constructor(private readonly emit: (projection: ConversationScriptProjection) => void) {}

  /** start 建卡（编写中）；delta 只累积不发；end 转为执行中并带上完整源码。observe 不建卡。 */
  public program(turnId: string, event: ProgramEvent): void {
    if (event.kind !== 'execute') return
    const id = `conversation:script:${event.runId}:${turnId}:${event.index}`
    if (event.phase === 'start') {
      this.turns.set(turnId, [...(this.turns.get(turnId) ?? []), id])
      this.open(id, event.runId, turnId, 'writing')
      this.publish(id)
      return
    }
    const card = this.cards.get(id)
    if (!card) return
    if (event.phase === 'delta') {
      card.body += event.text
      return
    }
    this.update(id, { status: 'running', ...clipSource(card.body) })
  }

  /** 回合的执行摘要按顺序对上这一回合的卡；程序事件没建出卡的，按摘要补一张，之后的追踪沿用它。 */
  public trace(trace: ActTurnTrace): void {
    for (const execution of trace.executions) {
      const adopted = `conversation:script:${trace.runId}:${trace.turnId}:${execution.executionId}`
      const id =
        this.turns.get(trace.turnId)?.[execution.position] ??
        (this.cards.has(adopted)
          ? adopted
          : this.open(adopted, trace.runId, trace.turnId, 'running'))
      const card = this.cards.get(id)!
      this.update(id, {
        status: execution.status === 'unknown' ? 'failed' : execution.status,
        calls: trace.invocations
          .filter((invocation) => invocation.executionId === execution.executionId)
          .map((invocation) => invocation.summary),
        error: describeFailure(execution),
        ...clipSource(card.body || execution.source),
      })
    }
  }

  /** 协议没通过的回合一段程序都没执行：撤掉它写的卡，修复后的回合会重新写。 */
  public reject(turnId: string): void {
    for (const id of this.turns.get(turnId) ?? []) this.update(id, { status: 'discarded' })
    this.turns.delete(turnId)
  }

  /** 运行结束：还在编写或执行中的卡不会再有结果，按取消收尾。 */
  public settle(): void {
    for (const [id, card] of this.cards)
      if (card.projection.status === 'writing' || card.projection.status === 'running')
        this.update(id, { status: 'cancelled' })
  }

  /** 登记一张空卡；由调用方在内容就绪后发出。 */
  private open(id: string, runId: string, turnId: string, status: 'writing' | 'running'): string {
    this.cards.set(id, {
      projection: {
        id,
        runId,
        turnId,
        status,
        source: '',
        sourceTruncated: false,
        calls: [],
        error: null,
      },
      body: '',
      delivered: '',
    })
    return id
  }

  private update(id: string, patch: Partial<ConversationScriptProjection>): void {
    const card = this.cards.get(id)
    if (!card) return
    card.projection = { ...card.projection, ...patch }
    this.publish(id)
  }

  private publish(id: string): void {
    const card = this.cards.get(id)!
    const fingerprint = JSON.stringify(card.projection)
    if (fingerprint === card.delivered) return
    card.delivered = fingerprint
    this.emit(card.projection)
  }
}

function clipSource(
  text: string
): Pick<ConversationScriptProjection, 'source' | 'sourceTruncated'> {
  return {
    source: text.slice(0, ConversationScriptSourceMaxChars),
    sourceTruncated: text.length > ConversationScriptSourceMaxChars,
  }
}

/** 能力调用失败时脚本运行时给模型附上的「（调用 …，效果 …）」；卡片展开后逐次调用都有，原因行不重复。 */
const CallSuffix = /（调用 [^，）]+，效果 [a-z]+）$/u

/** 卡片上的一句原因：失败带出错行；外部效果未知时提示先核对。 */
function describeFailure(execution: ActExecutionSummary): Nullable<string> {
  const failure = execution.failure
  let reason: Nullable<string> = null
  if (failure) {
    const message = failure.message.replace(CallSuffix, '')
    reason = isNull(failure.line) ? message : `第 ${failure.line} 行：${message}`
  }
  if (execution.status !== 'unknown') return reason
  return reason ? `${reason}（有调用的外部效果未知，需要核对）` : '有调用的外部效果未知，需要核对。'
}
