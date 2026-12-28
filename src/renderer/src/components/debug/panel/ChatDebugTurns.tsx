import { Fragment, memo, useMemo, useState, useEffect, useRef } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import type { ChatDebugContext, ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'
import type { ReactElement } from 'react'

import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { isEmpty } from '@velaros-ai/velaros/core'

import { useDebugTurnDetail } from '@/hooks/debug/useDebugTurnDetail'
import { useI18n } from '@/i18n/core/I18nContext'
import {
  type DebugTraceBranch,
  groupDebugRuns,
  debugTraceTotals,
  debugTurnTone,
  formatDebugCache,
  formatDebugDuration,
  formatDebugModel,
} from '@/utils/debug/debugTurns'
import { formatExactNumber } from '@/utils/numberFormat.utils'

import { ChatDebugTurnBody } from './ChatDebugTurnBody'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

export interface ChatDebugTurnTrace {
  rootSessionId: string
  contextId: Nullable<string>
  contexts: readonly ChatDebugContext[]
  setContextId: (contextId: Nullable<string>) => void
  page: Nullable<ChatDebugTracePage>
  branches: DebugTraceBranch[]
  loading: boolean
  error: Nullable<string>
  reload: () => void
  branch: Nullable<string>
  setBranch: (branch: Nullable<string>) => void
}

interface ChatDebugTurnsProps {
  trace: ChatDebugTurnTrace
  focusSequence: Nullable<number>
}

function TurnBadges({ turn }: { turn: ChatDebugTurn }): ReactElement {
  const { t } = useI18n()
  const failed = turn.executions.filter(
    (execution) => execution.status === 'failed' || execution.status === 'cancelled'
  ).length
  const blocked = turn.completions.filter((completion) => !completion.completed).length
  const failedCalls = turn.executions.reduce(
    (count, job) =>
      job.collection === 'reused' || job.collection === 'paused'
        ? count
        : count + job.calls.filter((call) => call.status === 'failed').length,
    0
  )
  const badges = [
    failedCalls > 0 && { label: t('debug.failedCalls', { count: failedCalls }), tone: 'error' },
    turn.response === 'rejected' && {
      label:
        turn.finish === 'length'
          ? t('debug.eval.finding_truncated')
          : t('debug.turns.badges.rejected'),
      tone: 'error',
    },
    !isEmpty(turn.executions) && {
      label: t('debug.turns.badges.executions', { count: turn.executions.length }),
      tone: 'neutral',
    },
    failed > 0 && { label: t('debug.turns.badges.failed', { count: failed }), tone: 'error' },
    !isEmpty(turn.agents) && {
      label: t('debug.turns.badges.agents', { count: turn.agents.length }),
      tone: 'neutral',
    },
    blocked > 0 && { label: t('debug.turns.badges.blocked', { count: blocked }), tone: 'warning' },
    turn.completions.some((completion) => completion.completed) && {
      label: t('debug.turns.badges.completed'),
      tone: 'success',
    },
    !isEmpty(turn.gaps) && { label: t('debug.turns.badges.gaps'), tone: 'warning' },
  ].filter((badge): badge is { label: string; tone: string } => !!badge)
  if (isEmpty(badges)) return <></>
  return (
    <div className={styles.turnBadges}>
      {badges.map((badge) => (
        <span key={badge.label} className={styles.turnBadge} data-tone={badge.tone}>
          {badge.label}
        </span>
      ))}
    </div>
  )
}

/** 一个回合一张完整卡片；其他分区更新时保持卡片引用。 */
const TurnItem = memo(function TurnItem({
  focused,
  turn,
  onOpenBranch,
  rootSessionId,
  contextId,
  branch,
}: {
  focused: boolean
  turn: ChatDebugTurn
  onOpenBranch: (sessionId: string) => void
  rootSessionId: string
  contextId: string
  branch: Nullable<string>
}): ReactElement {
  const [open, setOpen] = useState(focused)
  const heading = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!focused) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start' })
  }, [focused])
  const { t, locale } = useI18n()
  const tone = debugTurnTone(turn)
  const tokens = (value: number): string => formatExactNumber(locale, value)
  const title = [
    t('debug.turns.title', { turn: turn.turn }),
    turn.repair > 0 && t('debug.turns.repair', { repair: turn.repair }),
    formatDebugModel(turn.model),
  ]
    .filter((part) => !!part)
    .join(' · ')
  const description = [
    turn.usage
      ? t('debug.turns.usage', {
          input: tokens(turn.usage.inputTokens),
          cache: formatDebugCache(locale, turn.usage.cacheReadTokens, turn.usage.inputTokens),
          output: tokens(turn.usage.outputTokens),
        })
      : t('debug.turns.noUsage'),
    t('debug.turns.timingModel', { time: formatDebugDuration(turn.timing.modelMs) }),
  ].join(' · ')

  return (
    <article className={styles.turnCard} data-tone={tone}>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className={styles.turnSummary} ref={heading} title={t('debug.turns.loadDetails')}>
          <div className={styles.turnSummaryCopy}>
            <div className={styles.turnTitle}>{title}</div>
            <div className={styles.turnDescription}>{description}</div>
            <TurnBadges turn={turn} />
          </div>
          <CaretRightIcon aria-hidden="true" size={14} />
        </summary>
        {open && (
          <LoadedTurnBody
            rootSessionId={rootSessionId}
            contextId={contextId}
            branch={branch}
            sequence={turn.sequence}
            onOpenBranch={onOpenBranch}
          />
        )}
      </details>
    </article>
  )
})

function LoadedTurnBody({
  rootSessionId,
  contextId,
  branch,
  sequence,
  onOpenBranch,
}: {
  rootSessionId: string
  contextId: string
  branch: Nullable<string>
  sequence: number
  onOpenBranch: (sessionId: string) => void
}): ReactElement {
  const { t } = useI18n()
  const { turn, error } = useDebugTurnDetail(rootSessionId, contextId, branch, sequence)
  return (
    <div className={styles.turnBody}>
      {turn ? (
        <ChatDebugTurnBody turn={turn} onOpenBranch={onOpenBranch} />
      ) : (
        <Paragraph spacing="none">{error ?? t('common.loading')}</Paragraph>
      )}
    </div>
  )
}

/** 完整显示会话或支线的每次模型请求，最新回合在最上面。 */
export function ChatDebugTurns({ trace, focusSequence }: ChatDebugTurnsProps): ReactElement {
  const { t, locale } = useI18n()
  const { page, loading, error, branch, setBranch } = trace
  const turns = useMemo(() => [...(page?.turns ?? [])].reverse(), [page])
  const runs = useMemo(() => groupDebugRuns(page?.turns ?? []), [page])
  const totals = useMemo(() => debugTraceTotals(page?.turns ?? []), [page])
  const tokens = (value: number): string => formatExactNumber(locale, value)

  const summary = [
    [t('debug.input'), tokens(totals.inputTokens)],
    [t('debug.output'), tokens(totals.outputTokens)],
    [
      t('debug.cache'),
      totals.cacheInputTokens
        ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
            totals.cacheReadTokens / totals.cacheInputTokens
          )
        : '—',
    ],
    [t('debug.modelTime'), formatDebugDuration(totals.modelMs)],
  ] as const
  return (
    <section className={styles.turnsSection}>
      {!isEmpty(turns) && (
        <dl
          className={styles.turnsTotals}
          title={t('debug.turns.totals', {
            turns: turns.length,
            input: tokens(totals.inputTokens),
            cache: formatDebugCache(locale, totals.cacheReadTokens, totals.cacheInputTokens),
            output: tokens(totals.outputTokens),
            time: formatDebugDuration(totals.modelMs),
          })}
        >
          {summary.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!error && (
        <Paragraph spacing="none" className={styles.failure}>
          {error}
        </Paragraph>
      )}
      {isEmpty(turns) ? (
        <Paragraph spacing="none" className={styles.empty}>
          {loading ? '…' : t('debug.turns.empty')}
        </Paragraph>
      ) : (
        turns.map((turn, index) => (
          <Fragment key={`${page!.contextId}:${page!.sessionId}:${turn.turnId}`}>
            {turns[index - 1]?.runId !== turn.runId && (
              <h3 className={styles.runTitle} title={turn.runId}>
                {t('debug.eval.run', { number: runs.get(turn.runId)!.number })}
              </h3>
            )}
            <TurnItem
              turn={turn}
              focused={focusSequence === turn.sequence}
              rootSessionId={trace.rootSessionId}
              contextId={page!.contextId!}
              branch={branch}
              onOpenBranch={setBranch}
            />
          </Fragment>
        ))
      )}
      {!!page?.omitted && (
        <Paragraph spacing="none" className={styles.empty}>
          {t('debug.turns.omitted', { count: page.omitted })}
        </Paragraph>
      )}
    </section>
  )
}
