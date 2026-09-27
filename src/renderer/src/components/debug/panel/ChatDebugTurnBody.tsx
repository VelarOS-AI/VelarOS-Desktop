import { useState } from 'react'
import type {
  ChatDebugExecution,
  ChatDebugTurn,
  ChatDebugTurnDetail,
  ChatDebugTurnDetailRequest,
} from '@velaros/ipc'
import type { ReactElement, ReactNode } from 'react'

import { isEmpty, isNotNull, isNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { formatDebugDuration } from '@/utils/debug/debugTurns'
import { formatExactNumber } from '@/utils/format/numberFormat.utils'

import { DebugJsonBlock } from './DebugJsonBlock'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

interface ChatDebugTurnBodyProps {
  turn: ChatDebugTurn
  sessionId: string
  branch: Nullable<string>
  onOpenBranch: (sessionId: string) => void
}

function Block({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className={styles.block}>
      <Paragraph spacing="none" className={styles.blockTitle}>
        {title}
      </Paragraph>
      {children}
    </section>
  )
}

function ExecutionCard({ execution }: { execution: ChatDebugExecution }): ReactElement {
  const { t } = useI18n()
  const failed = execution.status === 'failed' || execution.status === 'cancelled'
  return (
    <div className={styles.executionCard} data-failed={failed}>
      <div className={styles.executionHeader}>
        <span className={styles.executionKind}>{t(`debug.turns.kind.${execution.kind}`)}</span>
        <span>{t(`debug.turns.status.${execution.status}`)}</span>
        <span>{formatDebugDuration(execution.durationMs)}</span>
      </div>
      {!!execution.failure && (
        <Paragraph spacing="none" className={styles.failure}>
          {execution.failure.code}
          {isNotNull(execution.failure.line) &&
            ` · ${t('debug.turns.failureLine', { line: execution.failure.line })}`}
          {` · ${execution.failure.message}`}
        </Paragraph>
      )}
      <DebugJsonBlock value={execution.source} previewLines={6} />
      {isEmpty(execution.calls) ? (
        <Paragraph spacing="none" className={styles.empty}>
          {t('debug.turns.noCalls')}
        </Paragraph>
      ) : (
        execution.calls.map((call, index) => (
          <details key={index} className={styles.callRow}>
            <summary className={styles.callSummary}>
              <span className={styles.callName}>
                {call.module}.{call.operation}
              </span>
              <span className={styles.callMeta} data-status={call.status}>
                {t(`debug.turns.status.${call.status}`)} · {t(`debug.turns.effect.${call.effect}`)}
              </span>
            </summary>
            <div className={styles.callBody}>
              <Paragraph spacing="none" className={styles.blockTitle}>
                {t('debug.turns.input')}
              </Paragraph>
              <DebugJsonBlock value={call.input} previewLines={4} />
              <Paragraph spacing="none" className={styles.blockTitle}>
                {t('debug.turns.output')}
              </Paragraph>
              <DebugJsonBlock value={call.output} previewLines={6} />
            </div>
          </details>
        ))
      )}
    </div>
  )
}

/** 回合的原文按需取：封存请求的系统指令与消息、模型回复原文与协议判定。 */
function TurnRaw({
  sessionId,
  branch,
  sequence,
}: {
  sessionId: string
  branch: Nullable<string>
  sequence: number
}): ReactElement {
  const { t } = useI18n()
  const [detail, setDetail] = useState<Nullable<ChatDebugTurnDetail>>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const request: ChatDebugTurnDetailRequest = { sessionId, sequence }
      if (branch) request.branch = branch
      const result = await rendererIpc.chat.getDebugTurnDetail(request)
      if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
      setDetail(result.data)
      setError(null)
    } catch (failure) {
      setError(AppError.getMessage(failure))
    } finally {
      setLoading(false)
    }
  }

  if (!detail)
    return (
      <div className={styles.rawLoader}>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={load}>
          {t('debug.turns.loadRaw')}
        </Button>
        {!!error && (
          <Paragraph spacing="none" className={styles.failure}>
            {error}
          </Paragraph>
        )}
      </div>
    )

  const truncated = (flag: boolean): string => (flag ? t('debug.turns.truncated') : '')
  return (
    <>
      {!!detail.fingerprint && <pre className={styles.code}>{detail.fingerprint}</pre>}
      <Paragraph spacing="none" className={styles.blockTitle}>
        {t('debug.turns.rawSystem')}
        {truncated(detail.systemTruncated)}
      </Paragraph>
      <DebugJsonBlock value={detail.system} previewLines={8} />
      <Paragraph spacing="none" className={styles.blockTitle}>
        {t('debug.turns.rawMessages')}
        {truncated(detail.messagesTruncated)}
      </Paragraph>
      {detail.mediaOmitted && (
        <Paragraph spacing="none" className={styles.empty}>
          {t('debug.turns.mediaOmitted')}
        </Paragraph>
      )}
      <DebugJsonBlock value={detail.messages} previewLines={8} />
      <Paragraph spacing="none" className={styles.blockTitle}>
        {t('debug.turns.rawResponse')}
        {truncated(detail.responseTruncated)}
      </Paragraph>
      <DebugJsonBlock value={detail.response} previewLines={8} />
      <Paragraph spacing="none" className={styles.blockTitle}>
        {t('debug.turns.rawDecision')}
        {truncated(detail.decisionTruncated)}
      </Paragraph>
      <DebugJsonBlock value={detail.decision} previewLines={8} />
    </>
  )
}

/** 一个回合展开之后：回复、程序与调用、观察、子任务、收尾检查、状态、耗时与用量、证据缺口、原文。 */
export function ChatDebugTurnBody({
  turn,
  sessionId,
  branch,
  onOpenBranch,
}: ChatDebugTurnBodyProps): ReactElement {
  const { t, locale } = useI18n()
  const tokens = (value: Nullable<number>): string =>
    isNull(value) ? '—' : formatExactNumber(locale, value)
  const responseLabel =
    turn.response === 'accepted'
      ? t('debug.turns.response.accepted')
      : turn.response === 'rejected'
        ? t('debug.turns.response.rejected')
        : (turn.response ?? t('debug.turns.status.running'))

  return (
    <div className={styles.turnSections}>
      {!isEmpty(turn.executions) && (
        <Block title={t('debug.turns.sections.executions')}>
          {turn.executions.map((execution) => (
            <ExecutionCard key={execution.executionId} execution={execution} />
          ))}
        </Block>
      )}

      {!!turn.observe && (
        <Block title={t('debug.turns.sections.observation')}>
          <Paragraph spacing="none" className={styles.turnMeta}>
            {turn.observe.status}
            {turn.observe.failure && ` · ${turn.observe.failure}`}
          </Paragraph>
        </Block>
      )}

      {!isEmpty(turn.agents) && (
        <Block title={t('debug.turns.sections.agents')}>
          {turn.agents.map((agent) => (
            <div key={`${agent.id}:${agent.sessionId}`} className={styles.executionCard}>
              <div className={styles.executionHeader}>
                <span className={styles.executionKind}>{agent.profile}</span>
                <span>{agent.status}</span>
                <span>{formatDebugDuration(agent.durationMs)}</span>
              </div>
              <pre className={styles.code}>{agent.task}</pre>
              {!!agent.error && (
                <Paragraph spacing="none" className={styles.failure}>
                  {agent.error}
                </Paragraph>
              )}
              {!!agent.answer && <DebugJsonBlock value={agent.answer} previewLines={4} />}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={styles.agentLink}
                onClick={() => onOpenBranch(agent.sessionId)}
              >
                {t('debug.turns.viewBranch')}
              </Button>
            </div>
          ))}
        </Block>
      )}

      {!isEmpty(turn.verifications) && (
        <Block title={t('debug.turns.sections.verifications')}>
          {turn.verifications.map((verification, index) => (
            <Paragraph
              key={index}
              spacing="none"
              className={verification.completed ? styles.turnMeta : styles.failure}
            >
              {[
                verification.completed
                  ? t('debug.turns.verificationPassed')
                  : t('debug.turns.verificationBlocked'),
                verification.reason,
                verification.recovery &&
                  t('debug.turns.recovery', { recovery: verification.recovery }),
              ]
                .filter((part) => !!part)
                .join(' · ')}
            </Paragraph>
          ))}
        </Block>
      )}

      <Block title={t('debug.turns.sections.reply')}>
        <Paragraph spacing="none" className={styles.turnMeta}>
          {[
            responseLabel,
            turn.finish && t('debug.turns.finish', { reason: turn.finish }),
            turn.done && t('debug.turns.done'),
          ]
            .filter((part) => !!part)
            .join(' · ')}
        </Paragraph>
        {!!turn.error && (
          <Paragraph spacing="none" className={styles.failure}>
            {turn.error}
          </Paragraph>
        )}
        {!!turn.message && <DebugJsonBlock value={turn.message} previewLines={4} />}
      </Block>

      <Block title={t('debug.turns.sections.timing')}>
        <Paragraph spacing="none" className={styles.turnMeta}>
          {[
            t('debug.turns.timingObservation', {
              time: formatDebugDuration(turn.timing.observationMs),
            }),
            t('debug.turns.timingContext', { time: formatDebugDuration(turn.timing.contextMs) }),
            t('debug.turns.timingModel', { time: formatDebugDuration(turn.timing.modelMs) }),
            t('debug.turns.timingFirstText', {
              time: formatDebugDuration(turn.timing.firstTextMs),
            }),
          ].join(' · ')}
        </Paragraph>
        <Paragraph spacing="none" className={styles.turnMeta}>
          {[
            turn.usage
              ? t('debug.turns.usage', {
                  input: tokens(turn.usage.inputTokens),
                  cache: tokens(turn.usage.cacheReadTokens),
                  output: tokens(turn.usage.outputTokens),
                })
              : t('debug.turns.noUsage'),
            t('debug.turns.admission', {
              input: tokens(turn.admission.inputTokens),
              output: tokens(turn.admission.outputTokens),
            }),
          ].join(' · ')}
        </Paragraph>
        {!isEmpty(turn.states) && (
          <Paragraph spacing="none" className={styles.turnMeta}>
            {turn.states.join(' → ')}
          </Paragraph>
        )}
      </Block>

      {!isEmpty(turn.gaps) && (
        <Block title={t('debug.turns.sections.gaps')}>
          {turn.gaps.map((gap, index) => (
            <Paragraph key={index} spacing="none" className={styles.failure}>
              {gap}
            </Paragraph>
          ))}
        </Block>
      )}

      <Block title={t('debug.turns.sections.raw')}>
        <TurnRaw sessionId={sessionId} branch={branch} sequence={turn.sequence} />
      </Block>
    </div>
  )
}
