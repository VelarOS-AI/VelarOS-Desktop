import { memo, useMemo, useState } from 'react'
import { ArrowClockwiseIcon, CaretDownIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Select, type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import type { ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'
import type { ReactElement } from 'react'

import { debugTraceTotals, debugTurnTone, formatDebugDuration } from '@utils/debug/debugTurns'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

import { ChatDebugTurnBody } from './ChatDebugTurnBody'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

/** 支线选择里根会话的取值。 */
const RootBranch = '__root__'

export interface ChatDebugTurnTrace {
  page: Nullable<ChatDebugTracePage>
  loading: boolean
  error: Nullable<string>
  reload: () => void
  branch: Nullable<string>
  setBranch: (branch: Nullable<string>) => void
}

interface ChatDebugTurnsProps {
  sessionId: string
  trace: ChatDebugTurnTrace
}

function shortId(sessionId: string): string {
  return sessionId.length > 12 ? sessionId.slice(-8) : sessionId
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

/**
 * 一个回合一张卡。面板别的分区（控制台、日志）每来一条就整块重渲染，卡片只在自己的回合变了才重渲染，
 * 长列表不跟着控制台的节奏重算。
 */
const TurnItem = memo(function TurnItem({
  turn,
  defaultOpen,
  sessionId,
  branch,
  onOpenBranch,
}: {
  turn: ChatDebugTurn
  defaultOpen: boolean
  sessionId: string
  branch: Nullable<string>
  onOpenBranch: (sessionId: string) => void
}): ReactElement {
  const { t, locale } = useI18n()
  // 只在第一次出现时决定展不展开；之后由用户开合，新回合进来不把它收起来
  const [expanded, setExpanded] = useState(defaultOpen)
  const tone = debugTurnTone(turn)
  const tokens = (value: number): string => formatExactNumber(locale, value)
  const title = [
    t('debug.turns.title', { turn: turn.turn }),
    turn.repair > 0 && t('debug.turns.repair', { repair: turn.repair }),
    turn.model,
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
    <details
      className={styles.turnCard}
      data-tone={tone}
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className={styles.turnSummary}>
        <div className={styles.turnSummaryCopy}>
          <div className={styles.turnTitle}>{title}</div>
          <div className={styles.turnDescription}>{description}</div>
          <TurnBadges turn={turn} />
        </div>
        <CaretDownIcon size={14} className={styles.turnCaret} />
      </summary>
      {expanded && (
        <div className={styles.turnBody}>
          <ChatDebugTurnBody
            turn={turn}
            sessionId={sessionId}
            branch={branch}
            onOpenBranch={onOpenBranch}
          />
        </div>
      )}
    </details>
  )
})

/**
 * 「回合」分区：这个会话（或它的一条支线）每次模型请求一行，最新的在最上面、默认展开；
 * 行上是用量、耗时与出了什么事，展开看程序与调用、子任务、收尾检查和原文。
 */
export function ChatDebugTurns({ sessionId, trace }: ChatDebugTurnsProps): ReactElement {
  const { t, locale } = useI18n()
  const { page, loading, error, reload, branch, setBranch } = trace
  const turns = useMemo(() => [...(page?.turns ?? [])].reverse(), [page])
  const totals = useMemo(() => debugTraceTotals(page?.turns ?? []), [page])
  const tokens = (value: number): string => formatExactNumber(locale, value)

  const branchOptions = useMemo((): Array<SelectOption> => {
    const listed = page?.branches ?? []
    const options: SelectOption[] = [
      { value: RootBranch, label: t('debug.turns.branchRoot') },
      ...listed.map((item) => ({
        value: item.sessionId,
        label: t(`debug.turns.branch.${item.kind}`, { id: shortId(item.sessionId) }),
      })),
    ]
    // 从子任务那一行跳过去的支线可能不在当前任务的支线表里，照样列出来
    if (branch && !listed.some((item) => item.sessionId === branch))
      options.push({ value: branch, label: t('debug.turns.branch.agent', { id: shortId(branch) }) })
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
        turns.map((turn, index) => (
          <TurnItem
            key={turn.turnId}
            turn={turn}
            defaultOpen={index === 0}
            sessionId={sessionId}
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
