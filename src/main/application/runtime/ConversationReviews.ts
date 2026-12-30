import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ChatReview, ChatReviewAnswer, ChatReviewItem } from '@velaros/ipc'
import { renderSkillDraft, type SkillDraft } from '@velaros-ai/host-runtime/SkillCapture'
import { Log } from '@velaros-ai/velaros/core'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import type { MemoryScopeApi } from '@velaros-ai/velaros/memory'
import { sha256Hex } from '../../utils/storage'
import { saveReviewedSkill } from '../services/SkillCapture'

import {
  type Card,
  type SkillCard,
  type Scope,
  readReviewCards,
  saveReviewCards,
} from '../../infrastructure/storage/ConversationReviewStore'
const log = Log.tag('ConversationReviews')
interface ReviewSession {
  directory: string
  contexts: ReadonlySet<string>
  assertCurrent(): void
  skillRoot?: string
  allowSkill(): boolean
  memory(scope: Scope, contextId: string): Promise<MemoryScopeApi | undefined>
  settleSkill(card: SkillCard, result: 'saved' | 'declined'): Promise<void>
}

function view(card: Card, session: ReviewSession): ChatReviewItem | undefined {
  if (card.kind === 'memory')
    return { kind: card.kind, scope: card.scope, statement: card.statement }
  if (!session.skillRoot) return
  const preview = renderSkillDraft(session.skillRoot, card.language, card.draft)
  if (preview)
    return { kind: card.kind, name: preview.draft.name, detail: preview.message, saved: card.saved }
}

/** 会话目录是唯一事实来源。卡片读写按会话串行，用户审批不持有模型或运行句柄。 */
export class ConversationReviews {
  private readonly queue = createKeyedSerialQueue()
  private readonly writes = new Set<Promise<unknown>>()
  private readonly listeners = new Set<(sessionId: string) => void>()
  public constructor(
    private readonly open: (sessionId: string) => Promise<ReviewSession | undefined>
  ) {}

  public subscribe(listener: (sessionId: string) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public async drain(sessionId?: string) {
    if (sessionId !== undefined) await this.queue.run(sessionId, () => undefined)
    else await Promise.allSettled([...this.writes])
  }

  public read(sessionId: string): Promise<ChatReview[]> {
    return this.queue.run(sessionId, async () => {
      const session = await this.open(sessionId)
      if (!session) return []
      const rows = new Map<string, ChatReview>()
      for (const card of await readReviewCards(
        join(session.directory, 'reviews.json'),
        sessionId
      )) {
        if (!session.contexts.has(card.contextId)) continue
        const item = view(card, session)
        if (!item) continue
        const { inputId, id } = card
        const row: ChatReview = rows.get(inputId) ?? { inputId, items: [] }
        row.items.push({ ...item, id })
        rows.set(inputId, row)
      }
      session.assertCurrent()
      return [...rows.values()]
    })
  }

  private async change(
    sessionId: string,
    apply: (cards: Card[], session: ReviewSession) => Promise<boolean>
  ) {
    const operation = this.queue.run(sessionId, async () => {
      const session = await this.open(sessionId)
      if (!session) return false
      const path = join(session.directory, 'reviews.json')
      const cards = await readReviewCards(path, sessionId)
      session.assertCurrent()
      if (!(await apply(cards, session))) return false
      await saveReviewCards(path, sessionId, cards)
      for (const listener of this.listeners) {
        try {
          listener(sessionId)
        } catch (error) {
          log.warn('后台复盘状态通知失败', error)
        }
      }
      return true
    })
    this.writes.add(operation)
    try {
      return await operation
    } finally {
      this.writes.delete(operation)
    }
  }

  private add(sessionId: string, card: Card, signal: AbortSignal) {
    return this.change(sessionId, async (cards, session) => {
      if (signal.aborted || !session.contexts.has(card.contextId)) return false
      if (
        card.kind === 'skill' &&
        (!session.allowSkill() ||
          cards.some((row) => row.kind === 'skill' && row.requestId === card.requestId))
      )
        return false
      cards.push(card)
      return true
    })
  }

  public propose(
    sessionId: string,
    inputId: string,
    contextId: string,
    language: 'zh' | 'en',
    draft: SkillDraft,
    receipt: { taskId: string; requestId: string },
    signal: AbortSignal
  ) {
    return this.add(
      sessionId,
      {
        id: randomUUID(),
        inputId,
        contextId,
        kind: 'skill',
        language,
        draft,
        saved: false,
        ...receipt,
      },
      signal
    )
  }

  public answer({ sessionId, inputId, id, action }: ChatReviewAnswer) {
    return this.change(sessionId, async (cards, session) => {
      const index = cards.findIndex((card) => card.id === id && card.inputId === inputId)
      const card = cards[index]
      if (!card || !session.contexts.has(card.contextId)) return false
      if (card.kind === 'memory') {
        if (action !== 'undo') return false
        const target = await session.memory(card.scope, card.contextId)
        session.assertCurrent()
        if (
          !target?.automation ||
          target.automation.kind !== card.scope ||
          sha256Hex(target.automation.key) !== card.owner
        )
          return false
        const identity = { id: card.memoryId, expectedRevision: card.revision }
        if (card.prior) await target.save({ ...card.prior, ...identity })
        else if (!(await target.remove(identity)).removed) return false
        cards.splice(index, 1)
        return true
      }
      if (card.saved || action === 'undo') return false
      if (action === 'approve') {
        const allowed = () => {
          session.assertCurrent()
          return session.allowSkill()
        }
        if (
          !session.skillRoot ||
          !(await saveReviewedSkill(
            session.skillRoot,
            card.language,
            card.draft,
            allowed,
            new AbortController().signal
          ))
        )
          return false
        card.saved = true
      } else cards.splice(index, 1)
      await session
        .settleSkill(card, card.saved ? 'saved' : 'declined')
        .catch((error: unknown) => log.warn('技能审批回执未更新', error))
      return true
    })
  }

  /** 保存自动修订前的有效原文，撤销时仅按当前版本做条件写入。 */
  public observeMemory(
    sessionId: string,
    inputId: string,
    contextId: string,
    target: MemoryScopeApi
  ): MemoryScopeApi {
    if (!target.automation) return target
    const { kind: scope, key } = target.automation
    let previous: Awaited<ReturnType<MemoryScopeApi['readConvention']>> = null
    return {
      ...target,
      reserveSuggestion: async (owner, candidate, signal) => {
        previous = await target.readConvention(candidate.id, signal)
        return target.reserveSuggestion(owner, candidate, signal)
      },
      acceptSuggestion: async (input, reservation, signal) => {
        const saved = await target.acceptSuggestion(input, reservation, signal)
        const prior =
          previous?.id === saved.id && previous.revision === reservation.revision ? previous : null
        await this.add(
          sessionId,
          {
            id: randomUUID(),
            inputId,
            contextId,
            kind: 'memory',
            scope,
            owner: sha256Hex(key),
            memoryId: saved.id,
            revision: saved.revision,
            statement: input.content,
            prior:
              prior && (prior.type === 'user' || prior.type === 'work')
                ? {
                    type: prior.type,
                    title: prior.title,
                    description: prior.description,
                    tags: prior.tags,
                    content: prior.content,
                  }
                : null,
          },
          signal
        ).catch((error: unknown) => log.warn('保存记忆卡失败', error))
        return saved
      },
    }
  }
}
