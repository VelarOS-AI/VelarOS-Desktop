import { memo, useMemo, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react'
import type { ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'
import type { ReactElement } from 'react'

import { isEmpty } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'

import { useDebugTurnDetail } from '@/hooks/debug/useDebugTurnDetail'
import { useI18n } from '@/i18n/core/I18nContext'
import {
  debugTraceTotals,
  debugTurnTone,
  formatDebugDuration,
  formatDebugModel,
} from '@/utils/debug/debugTurns'
import { formatExactNumber } from '@/utils/numberFormat.utils'

import { ChatDebugTurnBody } from './ChatDebugTurnBody'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

/** 支线选择里根会话的取值。 */
const RootBranch = '__root__'

export interface ChatDebugTurnTrace {
  rootSessionId: string
  page: Nullable<ChatDebugTracePage>
  loading: boolean
  error: Nullable<string>
  reload: () => void
  branch: Nullable<string>
  setBranch: (branch: Nullable<string>) => void
}

interface ChatDebugTurnsProps {
  trace: ChatDebugTurnTrace
}

function TurnBadges({ turn }: { turn: ChatDebugTurn }): ReactElement {
  const { t } = useI18n()
  const failed = turn.executions.filter(
    (execution) => execution.status === 'failed' || execution.status === 'cancelled'
  ).length
  const blocked = turn.verifications.filter((verification) => !verification.completed).length
  const badges = [
    turn.response === 'rejected' && { label: t('debug.turns.badges.rejected'), tone: 'error' },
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
    turn.verifications.some((verification) => verification.completed) && {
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
  turn,
  onOpenBranch,
  rootSessionId,
  branch,
}: {
  turn: ChatDebugTurn
  onOpenBranch: (sessionId: string) => void
  rootSessionId: string
  branch: Nullable<string>
}): ReactElement {
  const [open, setOpen] = useState(false)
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
          cache: tokens(turn.usage.cacheReadTokens),
          output: tokens(turn.usage.outputTokens),
        })
      : t('debug.turns.noUsage'),
    t('debug.turns.timingModel', { time: formatDebugDuration(turn.timing.modelMs) }),
  ].join(' · ')

  return (
    <article className={styles.turnCard} data-tone={tone}>
      <header className={styles.turnSummary}>
        <div className={styles.turnSummaryCopy}>
          <div className={styles.turnTitle}>{title}</div>
          <div className={styles.turnDescription}>{description}</div>
          <TurnBadges turn={turn} />
        </div>
      </header>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className={styles.turnDescription}>{t('debug.turns.loadDetails')}</summary>
        {open && (
          <LoadedTurnBody
            rootSessionId={rootSessionId}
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
  branch,
  sequence,
  onOpenBranch,
}: {
  rootSessionId: string
  branch: Nullable<string>
  sequence: number
  onOpenBranch: (sessionId: string) => void
}): ReactElement {
  const { t } = useI18n()
  const { turn, error } = useDebugTurnDetail(rootSessionId, branch, sequence)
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
export function ChatDebugTurns({ trace }: ChatDebugTurnsProps): ReactElement {
  const { t, locale } = useI18n()
  const { page, loading, error, reload, branch, setBranch } = trace
  const turns = useMemo(() => [...(page?.turns ?? [])].reverse(), [page])
  const totals = useMemo(() => debugTraceTotals(page?.turns ?? []), [page])
  const tokens = (value: number): string => formatExactNumber(locale, value)

  const branchOptions = useMemo((): SelectOption[] => {
    const listed = page?.branches ?? []
    const options: SelectOption[] = [
      { value: RootBranch, label: t('debug.turns.branchRoot') },
      ...listed.map((item) => ({
        value: item.sessionId,
        label: t(`debug.turns.branch.${item.kind}`, { id: item.sessionId }),
      })),
    ]
    // 从子任务那一行跳过去的支线可能不在当前任务的支线表里，照样列出来
    if (branch && !listed.some((item) => item.sessionId === branch))
      options.push({ value: branch, label: t('debug.turns.branch.agent', { id: branch }) })
    return options
  }, [branch, page, t])

  return (
    <section className={styles.turnsSection}>
      <div className={styles.turnsToolbar}>
        {branchOptions.length > 1 && (
          <Select
            size="xs"
            className={styles.turnsBranch}
            value={branch ?? RootBranch}
            options={branchOptions}
            onChange={(value) => setBranch(value === RootBranch ? null : value)}
          />
        )}
        <span className={styles.turnsTotals}>
          {t('debug.turns.totals', {
            turns: page?.turns.length ?? 0,
            input: tokens(totals.inputTokens),
            cache: tokens(totals.cacheReadTokens),
            output: tokens(totals.outputTokens),
            time: formatDebugDuration(totals.modelMs),
          })}
        </span>
        <IconButton
          label={t('debug.turns.reload')}
          size="icon-sm"
          className={styles.turnsReload}
          disabled={loading}
          onClick={reload}
        >
          <ArrowClockwiseIcon size={14} />
        </IconButton>
      </div>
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
        turns.map((turn) => (
          <TurnItem
            key={turn.turnId}
            turn={turn}
            rootSessionId={trace.rootSessionId}
            branch={branch}
            onOpenBranch={setBranch}
          />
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
