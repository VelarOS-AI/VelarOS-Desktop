import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { BookmarkSimpleIcon } from '@phosphor-icons/react/dist/csr/BookmarkSimple'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { StackIcon } from '@phosphor-icons/react/dist/csr/Stack'
import type { ChatReview, ChatReviewAnswer } from '@velaros/ipc'
import { reviewsByReply } from '@/runtime/conversation/reviewsByReply'
import type { ConversationView } from '@velaros-ai/ui/conversation'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import styles from '@/styles/components/chat/conversation/ConversationReview.module.css'

type AnchoredReview = ChatReview & { sessionId: string }
type Item = ChatReview['items'][number]
const empty = new Map<string, AnchoredReview>()
const Reviews = createContext<ReadonlyMap<string, AnchoredReview>>(empty)

export function ConversationReviewProvider({
  conversation,
  children,
}: {
  conversation: ConversationView
  children: ReactNode
}) {
  const { sessionId, messages } = conversation
  const [snapshot, setSnapshot] = useState<{ sessionId: string; rows: ChatReview[] }>()
  useEffect(() => {
    if (!sessionId) return
    let generation = 0
    const refresh = async () => {
      const current = ++generation
      try {
        const rows = Result.unwrap(await rendererIpc.chat.getReview({ sessionId }))
        if (current === generation) setSnapshot({ sessionId, rows })
      } catch (error) {
        Log.tag('ConversationReview').warn('读取后台复盘状态失败', error)
      }
    }
    const unsubscribe = rendererIpc.chat.onReviewChanged((event) => {
      if (event.sessionId === sessionId) void refresh()
    })
    void refresh()
    return () => {
      generation++
      unsubscribe()
    }
  }, [sessionId])
  const value = useMemo(
    () =>
      snapshot?.sessionId === sessionId
        ? reviewsByReply({ sessionId, messages }, snapshot.rows)
        : empty,
    [messages, sessionId, snapshot]
  )
  return <Reviews.Provider value={value}>{children}</Reviews.Provider>
}

export function ReviewAfterMessage({ messageId }: { messageId: string }) {
  const row = useContext(Reviews).get(messageId)
  return row ? <ReviewRow row={row} /> : null
}

function ReviewRow({ row }: { row: AnchoredReview }) {
  return (
    <div className={styles.root}>
      {row.items.map((item) =>
        item.kind === 'skill' ? (
          <SkillCard key={item.id} row={row} item={item} />
        ) : (
          <MemoryCard key={item.id} row={row} item={item} />
        )
      )}
    </div>
  )
}

function useReviewAction({ sessionId, inputId }: AnchoredReview, id: string) {
  const [state, setState] = useState<'ready' | 'pending' | 'error'>('ready')
  const answer = async (action: ChatReviewAnswer['action']) => {
    if (state === 'pending') return
    setState('pending')
    try {
      const handled = Result.unwrap(
        await rendererIpc.chat.answerReview({ sessionId, inputId, id, action })
      )
      if (!handled) setState('error')
    } catch (error) {
      Log.tag('ConversationReview').warn('处理复盘卡片失败', error)
      setState('error')
    }
  }
  return { answer, busy: state === 'pending', failed: state === 'error' }
}

function SkillCard({ row, item }: { row: AnchoredReview; item: Extract<Item, { kind: 'skill' }> }) {
  const { t } = useI18n()
  const { answer, busy, failed } = useReviewAction(row, item.id)
  return (
    <section className={styles.skill}>
      <details>
        <summary>
          <StackIcon size={17} />
          <strong>{t(item.saved ? 'chat.reviewSkillSaved' : 'chat.reviewSkill')}</strong>
          <span>{item.detail.split('\n', 1)[0]}</span>
          <CaretRightIcon size={14} />
        </summary>
        <pre>{item.detail}</pre>
      </details>
      {!item.saved && (
        <div className={styles.actions}>
          {failed && <span role="alert">{t('chat.reviewFailed')}</span>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void answer('cancel')}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void answer('approve')}>
            {t('chat.reviewApprove')}
          </Button>
        </div>
      )}
    </section>
  )
}

function MemoryCard({
  row,
  item,
}: {
  row: AnchoredReview
  item: Extract<Item, { kind: 'memory' }>
}) {
  const { t } = useI18n()
  const { answer, busy, failed } = useReviewAction(row, item.id)
  const scope =
    item.scope === 'project'
      ? 'chat.reviewProject'
      : item.scope === 'person'
        ? 'chat.reviewPerson'
        : 'chat.reviewUser'
  return (
    <section className={styles.memory}>
      <details>
        <summary>
          <BookmarkSimpleIcon size={16} weight="fill" />
          <strong>{t('chat.reviewMemory')}</strong>
          <span>{item.statement}</span>
          <CaretRightIcon size={14} />
        </summary>
        <div className={styles.statement}>
          {t(scope)}
          <p>{item.statement}</p>
        </div>
      </details>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void answer('undo')}>
        {t('chat.reviewUndo')}
      </Button>
      {failed && <span role="alert">{t('chat.reviewFailed')}</span>}
    </section>
  )
}
