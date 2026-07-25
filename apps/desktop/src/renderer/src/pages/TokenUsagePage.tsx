import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import bedrockIconUrl from '@lobehub/icons-static-svg/icons/bedrock-color.svg'
import anthropicIconUrl from '@lobehub/icons-static-svg/icons/claude-color.svg'
import cohereIconUrl from '@lobehub/icons-static-svg/icons/cohere.svg'
import deepSeekIconUrl from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import doubaoIconUrl from '@lobehub/icons-static-svg/icons/doubao-color.svg'
import geminiIconUrl from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import grokIconUrl from '@lobehub/icons-static-svg/icons/grok.svg'
import groqIconUrl from '@lobehub/icons-static-svg/icons/groq.svg'
import kimiIconUrl from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import metaIconUrl from '@lobehub/icons-static-svg/icons/meta-color.svg'
import minimaxIconUrl from '@lobehub/icons-static-svg/icons/minimax-color.svg'
import mistralIconUrl from '@lobehub/icons-static-svg/icons/mistral-color.svg'
import ollamaIconUrl from '@lobehub/icons-static-svg/icons/ollama.svg'
import openAiIconUrl from '@lobehub/icons-static-svg/icons/openai.svg'
import openRouterIconUrl from '@lobehub/icons-static-svg/icons/openrouter.svg'
import perplexityIconUrl from '@lobehub/icons-static-svg/icons/perplexity-color.svg'
import qwenIconUrl from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import zhipuIconUrl from '@lobehub/icons-static-svg/icons/zhipu-color.svg'
import { CaretDownIcon, CaretUpIcon, ChartLineUpIcon, SparkleIcon } from '@phosphor-icons/react'
import { isEmpty, isPresent, Log } from '@velaros-ai/core'
import type { CloudModelBillingSummary } from '@velaros-ai/core/types'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  CalendarDateRangePicker,
  type CalendarDateRangeValue,
} from '@velaros-ai/ui/primitives/forms/Calendar'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'

import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { usePetRealtimeUsageSessions } from '@/features/pet/petRealtimeUsage'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import {
  buildTokenUsageOverview,
  createTokenUsageCalendarSelection,
  formatLocalDateInput,
  type TokenUsageBucket,
  type TokenUsageModelBreakdown,
  type TokenUsageRangeMode,
  type TokenUsageRangeSelection,
} from './tokenUsagePage.model'

import styles from './TokenUsagePage.module.css'

const ChartWidth = 1000
const ChartHeight = 270
const ChartInset = { top: 18, right: 12, bottom: 42, left: 54 }

function formatCompactNumber(locale: string, value: number): string {
  const unit = value >= 1_000_000 ? 'M' : value >= 1_000 ? 'K' : ''
  const divisor = unit === 'M' ? 1_000_000 : unit === 'K' ? 1_000 : 1
  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: unit === 'M' ? 2 : unit === 'K' ? 1 : 0,
  }).format(value / divisor)
  return `${formatted}${unit}`
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatAxisTokens(locale: string, value: number): string {
  if (value === 0) return '0'
  return formatCompactNumber(locale, value)
}

function formatUsageRangeDisplay(locale: string, startAt: number, endAt: number): string {
  const start = new Date(startAt)
  const end = new Date(endAt)
  const formatter = new Intl.DateTimeFormat(locale, {
    month: locale === 'zh-CN' ? 'long' : 'short',
    day: 'numeric',
  })
  if (formatLocalDateInput(startAt) === formatLocalDateInput(endAt)) return formatter.format(start)
  return `${formatter.format(start)} – ${formatter.format(end)}`
}

function buildLinePath(buckets: TokenUsageBucket[], maxTokens: number): string {
  const plotWidth = ChartWidth - ChartInset.left - ChartInset.right
  const plotHeight = ChartHeight - ChartInset.top - ChartInset.bottom
  const divisor = Math.max(1, buckets.length - 1)
  return buckets
    .map((bucket, index) => {
      const x = ChartInset.left + (index / divisor) * plotWidth
      const y = ChartInset.top + plotHeight - (bucket.totalTokens / maxTokens) * plotHeight
      return `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
    })
    .join(' ')
}

function pickAxisLabels(buckets: TokenUsageBucket[]): Set<number> {
  const labels = new Set<number>()
  if (isEmpty(buckets)) return labels
  const targetCount = Math.min(6, buckets.length)
  for (let index = 0; index < targetCount; index += 1) {
    labels.add(Math.round((index / Math.max(1, targetCount - 1)) * (buckets.length - 1)))
  }
  return labels
}

function UsageLineChart({
  buckets,
  locale,
  emptyLabel,
  unitLabel,
}: {
  buckets: TokenUsageBucket[]
  locale: string
  emptyLabel: string
  unitLabel: string
}): ReactElement {
  const [activeIndex, setActiveIndex] = useState<Nullable<number>>(null)
  const maxObserved = Math.max(0, ...buckets.map((bucket) => bucket.totalTokens))
  const maxTokens = Math.max(1, Math.ceil(maxObserved / 10_000) * 10_000)
  const plotWidth = ChartWidth - ChartInset.left - ChartInset.right
  const plotHeight = ChartHeight - ChartInset.top - ChartInset.bottom
  const divisor = Math.max(1, buckets.length - 1)
  const linePath = buildLinePath(buckets, maxTokens)
  const axisLabels = pickAxisLabels(buckets)
  const activeBucket = isPresent(activeIndex) ? buckets[activeIndex] : null
  const activeX = isPresent(activeIndex) ? ChartInset.left + (activeIndex / divisor) * plotWidth : 0
  const activeY = activeBucket
    ? ChartInset.top + plotHeight - (activeBucket.totalTokens / maxTokens) * plotHeight
    : 0

  if (maxObserved === 0)
    return (
      <div className={styles.chartEmpty}>
        <ChartLineUpIcon size={23} />
        <span>{emptyLabel}</span>
      </div>
    )

  return (
    <div className={styles.chartFrame}>
      <span className={styles.chartUnit}>{unitLabel}</span>
      <div className={styles.chartCanvas}>
        <svg
          className={styles.chart}
          viewBox={`0 0 ${ChartWidth} ${ChartHeight}`}
          role="img"
          aria-label={unitLabel}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = ChartInset.top + plotHeight - ratio * plotHeight
            return (
              <g key={ratio}>
                <line
                  className={styles.chartGridLine}
                  x1={ChartInset.left}
                  x2={ChartWidth - ChartInset.right}
                  y1={y}
                  y2={y}
                />
                <text
                  className={styles.chartAxisText}
                  x={ChartInset.left - 12}
                  y={y + 4}
                  textAnchor="end"
                >
                  {formatAxisTokens(locale, maxTokens * ratio)}
                </text>
              </g>
            )
          })}
          <path
            className={styles.chartArea}
            d={`${linePath} L ${ChartWidth - ChartInset.right} ${ChartInset.top + plotHeight} L ${ChartInset.left} ${ChartInset.top + plotHeight} Z`}
          />
          <path className={styles.chartLine} d={linePath} />
          {buckets.map((bucket, index) => {
            const x = ChartInset.left + (index / divisor) * plotWidth
            const y = ChartInset.top + plotHeight - (bucket.totalTokens / maxTokens) * plotHeight
            return (
              <g key={bucket.key}>
                {axisLabels.has(index) && (
                  <text
                    className={styles.chartAxisText}
                    x={x}
                    y={ChartHeight - 12}
                    textAnchor="middle"
                  >
                    {bucket.shortLabel}
                  </text>
                )}
                <rect
                  className={styles.chartHitTarget}
                  x={x - Math.max(8, plotWidth / Math.max(1, buckets.length) / 2)}
                  y={ChartInset.top}
                  width={Math.max(16, plotWidth / Math.max(1, buckets.length))}
                  height={plotHeight}
                  tabIndex={bucket.totalTokens > 0 ? 0 : -1}
                  aria-label={`${bucket.label}: ${formatCompactNumber(locale, bucket.totalTokens)} Token`}
                  onMouseEnter={() => setActiveIndex(bucket.totalTokens > 0 ? index : null)}
                  onMouseLeave={() => setActiveIndex(null)}
                  onFocus={() => setActiveIndex(bucket.totalTokens > 0 ? index : null)}
                  onBlur={() => setActiveIndex(null)}
                />
                {activeIndex === index && bucket.totalTokens > 0 && (
                  <>
                    <line
                      className={styles.chartActiveLine}
                      x1={x}
                      x2={x}
                      y1={y}
                      y2={ChartInset.top + plotHeight}
                    />
                    <circle className={styles.chartActiveHalo} cx={x} cy={y} r={8} />
                    <circle className={styles.chartActivePoint} cx={x} cy={y} r={4} />
                  </>
                )}
              </g>
            )
          })}
        </svg>
        {!!activeBucket && activeBucket.totalTokens > 0 && isPresent(activeIndex) && (
          <div
            className={styles.chartTooltip}
            style={
              {
                '--tooltip-x': `${(activeX / ChartWidth) * 100}%`,
                '--tooltip-y': `${(activeY / ChartHeight) * 100}%`,
              } as CSSProperties
            }
          >
            <strong>{activeBucket.label}</strong>
            <span>{formatCompactNumber(locale, activeBucket.totalTokens)} Token</span>
          </div>
        )}
      </div>
    </div>
  )
}

function resolveModelIconUrl(model: TokenUsageModelBreakdown): Nullable<string> {
  const identity = `${model.provider} ${model.model} ${model.label}`.toLowerCase()
  if (identity.includes('claude') || identity.includes('anthropic')) return anthropicIconUrl
  if (identity.includes('deepseek')) return deepSeekIconUrl
  if (identity.includes('gemini') || identity.includes('gemma') || identity.includes('google'))
    return geminiIconUrl
  if (identity.includes('qwen') || identity.includes('alibaba')) return qwenIconUrl
  if (identity.includes('grok') || identity.includes('xai') || identity.includes('x-ai'))
    return grokIconUrl
  if (identity.includes('kimi') || identity.includes('moonshot')) return kimiIconUrl
  if (identity.includes('glm') || identity.includes('zhipu') || identity.includes('z-ai'))
    return zhipuIconUrl
  if (identity.includes('mistral') || identity.includes('codestral')) return mistralIconUrl
  if (identity.includes('minimax')) return minimaxIconUrl
  if (identity.includes('ollama')) return ollamaIconUrl
  if (identity.includes('openrouter')) return openRouterIconUrl
  if (identity.includes('llama') || identity.includes('meta')) return metaIconUrl
  if (identity.includes('perplexity') || identity.includes('sonar')) return perplexityIconUrl
  if (identity.includes('doubao') || identity.includes('volcengine')) return doubaoIconUrl
  if (identity.includes('bedrock') || identity.includes('amazon') || identity.includes('nova'))
    return bedrockIconUrl
  if (identity.includes('cohere') || identity.includes('command')) return cohereIconUrl
  if (identity.includes('groq')) return groqIconUrl
  if (
    identity.includes('openai') ||
    identity.includes('gpt') ||
    identity.includes('codex') ||
    /\bo[134](?:-|\b)/u.test(identity)
  )
    return openAiIconUrl
  return null
}

function ModelIcon({ model }: { model: TokenUsageModelBreakdown }): ReactElement {
  const iconUrl = resolveModelIconUrl(model)
  return iconUrl ? (
    <img src={iconUrl} alt="" aria-hidden="true" />
  ) : (
    <SparkleIcon size={18} weight="duotone" aria-hidden="true" />
  )
}

function ModelRow({
  model,
  locale,
}: {
  model: TokenUsageModelBreakdown
  locale: string
}): ReactElement {
  return (
    <li className={styles.modelRow}>
      <span className={styles.modelIdentity}>
        <span className={styles.modelIcon}>
          <ModelIcon model={model} />
        </span>
        <span className={styles.modelText}>
          <strong>{model.label}</strong>
          <span>{model.provider}</span>
        </span>
      </span>
      <span className={styles.modelTokens}>{formatCompactNumber(locale, model.totalTokens)}</span>
      <span className={styles.modelCost}>
        {model.hasUnpricedUsage ? '—' : formatUsd(model.costUsd)}
      </span>
      <span className={styles.modelShare}>
        <span className={styles.shareTrack}>
          <span
            className={styles.shareFill}
            style={{ '--usage-share': `${Math.max(2, model.share)}%` } as CSSProperties}
          />
        </span>
        <span>{Math.round(model.share)}%</span>
      </span>
    </li>
  )
}

export default function TokenUsagePage(): ReactElement {
  const { locale, t } = useI18n()
  const { state: accountState, getModelBilling } = useCloudAccount()
  const { catalog: pricingCatalog } = useModelPricing()
  const sessions = useChatStore((state) => state.chat.sessions)
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const [now] = useState(Date.now)
  const [billingState, setBillingState] =
    useState<Nullable<{ accountId: string; summary: CloudModelBillingSummary }>>(null)
  const [billingLoading, setBillingLoading] = useState(false)
  const [topUpsExpanded, setTopUpsExpanded] = useState(false)
  const [rangeSelection, setRangeSelection] = useState<TokenUsageRangeSelection>(() => ({
    mode: 'month',
    anchorDate: formatLocalDateInput(now),
  }))
  const accountId = accountState.status === 'ready' ? accountState.snapshot.account.id : undefined
  const realtimeUsageSessions = usePetRealtimeUsageSessions(accountId)

  const loadBilling = useCallback(async (): Promise<void> => {
    if (!accountId) return
    setBillingLoading(true)
    try {
      const summary = await getModelBilling({ limit: 40 })
      setBillingState({ accountId, summary })
    } catch (error) {
      Log.tag('cloud-model-billing').warn('Failed to load model billing', error)
    } finally {
      setBillingLoading(false)
    }
  }, [accountId, getModelBilling])

  useEffect(() => {
    void loadBilling()
  }, [loadBilling])

  const registeredAt =
    accountState.status === 'ready' ? accountState.snapshot.account.registeredAt : undefined
  const registeredTimestamp = registeredAt ? Date.parse(registeredAt) : Number.NaN
  const minimumDate = Number.isFinite(registeredTimestamp)
    ? formatLocalDateInput(Math.min(registeredTimestamp, now))
    : undefined
  const overview = useMemo(
    () =>
      buildTokenUsageOverview({
        sessions: [...sessions, ...realtimeUsageSessions],
        selection: rangeSelection,
        locale,
        minimumDate,
        now,
        pricingCatalog,
      }),
    [locale, minimumDate, now, pricingCatalog, rangeSelection, realtimeUsageSessions, sessions]
  )
  const rangeOptions: Array<{ value: TokenUsageRangeMode; label: string }> = [
    { value: 'day', label: t('account.tokenUsageDay') },
    { value: 'week', label: t('account.tokenUsageWeek') },
    { value: 'month', label: t('account.tokenUsageMonth') },
  ]
  const resolvedRange: Required<CalendarDateRangeValue> = {
    start: formatLocalDateInput(overview.startAt),
    end: formatLocalDateInput(overview.endAt),
  }
  const rangeDisplay = formatUsageRangeDisplay(locale, overview.startAt, overview.endAt)
  const billing = billingState && billingState.accountId === accountId ? billingState.summary : null
  const topUps = billing?.topUps ?? []
  const visibleTopUps = topUpsExpanded ? topUps : topUps.slice(0, 2)
  const formatBillingNumber = (value: number | undefined): string => {
    if (billingLoading && !billing) return '…'
    return isPresent(value) ? value.toLocaleString(locale) : '—'
  }

  const handlePresetChange = (nextMode: TokenUsageRangeMode): void => {
    if (nextMode === 'custom') return
    setRangeSelection((current) => ({
      mode: nextMode,
      anchorDate: current.mode === 'custom' ? current.endDate : current.anchorDate,
    }))
  }

  const handleRangeChange = (nextRange: Nullable<Required<CalendarDateRangeValue>>): void => {
    if (!nextRange) {
      const today = formatLocalDateInput(Date.now())
      setRangeSelection({ mode: 'day', anchorDate: today })
      return
    }

    setRangeSelection(createTokenUsageCalendarSelection(nextRange.start, nextRange.end))
  }

  return (
    <main className={styles.root}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div>
            <h1>{t('account.tokenUsageTitle')}</h1>
            <p>{t('account.tokenUsageSubtitle')}</p>
          </div>
          <div className={styles.rangeControls}>
            <SegmentedControl
              value={rangeSelection.mode}
              variant="subtle"
              options={rangeOptions}
              ariaLabel={t('account.tokenUsageRangeLabel')}
              className={styles.periodTabs}
              onChange={handlePresetChange}
            />
            <CalendarDateRangePicker
              value={resolvedRange}
              displayValue={rangeDisplay}
              localeCode={locale}
              maxValue={formatLocalDateInput(now)}
              minValue={minimumDate}
              weekStartsOn={1}
              ariaLabel={t('account.tokenUsageDatePicker')}
              calendarLabel={t('account.tokenUsageCalendar')}
              showClearAction={false}
              todayLabel={t('account.tokenUsageTodayAction')}
              className={styles.calendarPicker}
              onChange={handleRangeChange}
            />
          </div>
        </header>

        <section className={styles.metrics} aria-label={t('account.tokenUsageSummary')}>
          <article className={styles.metricGroup}>
            <h2>{t('account.tokenUsageTokenGroup')}</h2>
            <div className={styles.metricPrimary}>
              <span>{t('account.tokenUsageTotal')}</span>
              <strong>{formatCompactNumber(locale, overview.totalTokens)}</strong>
            </div>
            <dl className={styles.metricDetails}>
              <div>
                <dt>{t('account.tokenUsageInput')}</dt>
                <dd>{formatCompactNumber(locale, overview.inputTokens)}</dd>
              </div>
              <div>
                <dt>{t('account.tokenUsageOutput')}</dt>
                <dd>{formatCompactNumber(locale, overview.outputTokens)}</dd>
              </div>
            </dl>
          </article>

          <article className={styles.metricGroup}>
            <h2>{t('account.tokenUsageBillingGroup')}</h2>
            <div className={styles.metricPrimary}>
              <span className={styles.costLabel}>
                {t('account.tokenUsageEstimatedCost')}
                <em>{t('account.tokenUsageEstimateBadge')}</em>
              </span>
              <strong>{overview.hasUnpricedUsage ? '—' : formatUsd(overview.costUsd)}</strong>
            </div>
            <dl className={`${styles.metricDetails} ${styles.billingDetails}`}>
              <div>
                <dt>{t('account.modelBalance')}</dt>
                <dd>{formatBillingNumber(billing?.balanceCredits)}</dd>
              </div>
              <div>
                <dt>{t('account.totalModelCost')}</dt>
                <dd>{formatBillingNumber(billing?.totalCreditsUsed)}</dd>
              </div>
              <div>
                <dt>{t('account.totalTopUp')}</dt>
                <dd>{formatBillingNumber(billing?.totalPurchasedCredits)}</dd>
              </div>
            </dl>
          </article>
        </section>

        <section className={styles.chartSection}>
          <UsageLineChart
            buckets={overview.buckets}
            locale={locale}
            emptyLabel={hydrated ? t('account.tokenUsageEmpty') : t('account.loading')}
            unitLabel={t('account.tokenUsageChartUnit')}
          />
        </section>

        <section className={styles.breakdown}>
          <div className={styles.breakdownHeader}>
            <h2>{t('account.tokenUsageByModel')}</h2>
            <span>{t('account.tokenUsageAmount')}</span>
            <span>{t('account.tokenUsageCost')}</span>
            <span>{t('account.tokenUsageShare')}</span>
          </div>
          {isEmpty(overview.models) ? (
            <div className={styles.modelEmpty}>{t('account.tokenUsageModelEmpty')}</div>
          ) : (
            <ul className={styles.modelList}>
              {overview.models.slice(0, 6).map((model) => (
                <ModelRow key={model.key} model={model} locale={locale} />
              ))}
            </ul>
          )}
        </section>

        <section className={styles.recordsSection}>
          <h2>{t('account.topUpHistory')}</h2>
          <div className={styles.usageTableWrap} id="account-top-up-records">
            <table className={styles.usageTable}>
              <thead>
                <tr>
                  <th>{t('account.usageTime')}</th>
                  <th>{t('account.topUpCredits')}</th>
                  <th>{t('account.topUpPaid')}</th>
                </tr>
              </thead>
              <tbody>
                {visibleTopUps.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      }).format(new Date(item.completedAt))}
                    </td>
                    <td>
                      <strong>+{item.creditedCredits.toLocaleString(locale)}</strong>
                    </td>
                    <td>
                      <strong>
                        {new Intl.NumberFormat(locale, {
                          style: 'currency',
                          currency: item.currency,
                        }).format(item.paidMinorUnits / 100)}
                      </strong>
                    </td>
                  </tr>
                ))}
                {!billingLoading && visibleTopUps.length === 0 && (
                  <tr>
                    <td colSpan={3} className={styles.emptyTopUps}>
                      {t('account.noTopUpHistory')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {billingLoading && (
              <div className={styles.billingLoading}>{t('account.loadingBilling')}</div>
            )}
          </div>

          {topUps.length > 2 && (
            <Button
              className={styles.expandButton}
              variant="ghost"
              size="sm"
              aria-controls="account-top-up-records"
              aria-expanded={topUpsExpanded}
              onClick={() => setTopUpsExpanded((expanded) => !expanded)}
            >
              {topUpsExpanded ? t('account.collapseTopUps') : t('account.viewAllTopUps')}
              {topUpsExpanded ? <CaretUpIcon size={14} /> : <CaretDownIcon size={14} />}
            </Button>
          )}
        </section>

        <footer className={styles.notice}>
          <p>{t('account.tokenUsageDisclaimer')}</p>
          <p>{t('account.websiteOnlyNotice')}</p>
        </footer>
      </div>
    </main>
  )
}
