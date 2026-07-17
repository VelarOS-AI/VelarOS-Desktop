import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CaretUpIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'

import type { CloudModelBillingSummary, CloudModelUsageLineItem } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  formatAccountDate,
  type SoftwareEntitlementSnapshot,
} from '@/runtime/account/cloudAccountModel'

import styles from './AccountUsagePage.module.css'

const UsageChartDays = 14
const UsageChartWidth = 1000
const UsageChartHeight = 190
const UsageChartInset = { top: 14, right: 12, bottom: 34, left: 46 }
const MillisecondsPerDay = 24 * 60 * 60 * 1_000

interface CreditUsageBucket {
  credits: number
  key: string
  label: string
}

interface EntitlementPeriod {
  endAt: number
  progress: number
  remainingDays: number
  startAt: number
}

function resolveAccessDescription(
  software: SoftwareEntitlementSnapshot,
  locale: string,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (software.accessKind === 'none') return t('account.noAccess')
  if (software.accessKind === 'lifetime') return t('account.lifetimeAccess')
  if (software.accessKind === 'trial' && software.validUntil)
    return t('account.trialUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  if (software.accessKind === 'fixed-term' && software.validUntil)
    return t('account.redeemCodeUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  if (
    (software.accessKind === 'activation-code' || software.accessKind === 'redeem-code') &&
    software.validUntil
  )
    return t('account.redeemCodeUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  if (software.renewsAt)
    return t('account.renewsOn', { date: formatAccountDate(locale, software.renewsAt) })
  return t('account.activeAccess')
}

function startOfLocalDay(timestamp: number): Date {
  const value = new Date(timestamp)
  return new Date(value.getFullYear(), value.getMonth(), value.getDate())
}

function addLocalDays(value: Date, amount: number): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate() + amount)
}

function localDateKey(value: Date): string {
  const year = String(value.getFullYear())
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function buildCreditUsageBuckets(
  usage: readonly CloudModelUsageLineItem[],
  now: number,
  locale: string
): CreditUsageBucket[] {
  const end = startOfLocalDay(now)
  const start = addLocalDays(end, -(UsageChartDays - 1))
  const bucketCredits = new Map<string, number>()

  for (const item of usage) {
    const timestamp = Date.parse(item.createdAt)
    if (!Number.isFinite(timestamp) || timestamp < start.getTime()) continue
    const key = localDateKey(new Date(timestamp))
    bucketCredits.set(key, (bucketCredits.get(key) ?? 0) + Math.max(0, item.creditsUsed))
  }

  const labelFormatter = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' })
  return Array.from({ length: UsageChartDays }, (_, index) => {
    const date = addLocalDays(start, index)
    const key = localDateKey(date)
    return {
      credits: bucketCredits.get(key) ?? 0,
      key,
      label: labelFormatter.format(date),
    }
  })
}

function resolvePeriodStart(
  software: SoftwareEntitlementSnapshot,
  endAt: number,
  registeredAt?: string
): number {
  const registeredTimestamp = registeredAt ? Date.parse(registeredAt) : Number.NaN
  const usesGrantedPeriod =
    software.accessKind === 'trial' ||
    software.accessKind === 'fixed-term' ||
    software.accessKind === 'activation-code' ||
    software.accessKind === 'redeem-code' ||
    software.accessKind === 'admin-grant'
  if (usesGrantedPeriod && Number.isFinite(registeredTimestamp) && registeredTimestamp < endAt)
    return registeredTimestamp

  const start = new Date(endAt)
  if (software.billingInterval === 'year') start.setFullYear(start.getFullYear() - 1)
  else if (software.billingInterval === 'month') start.setMonth(start.getMonth() - 1)
  else start.setDate(start.getDate() - 30)
  return start.getTime()
}

function resolveEntitlementPeriod(
  software: SoftwareEntitlementSnapshot,
  now: number,
  registeredAt?: string
): Nullable<EntitlementPeriod> {
  const endValue = software.validUntil ?? software.renewsAt ?? software.updatesUntil
  if (!endValue) return null
  const endAt = Date.parse(endValue)
  if (!Number.isFinite(endAt)) return null

  const startAt = resolvePeriodStart(software, endAt, registeredAt)
  const duration = Math.max(1, endAt - startAt)
  return {
    endAt,
    progress: Math.min(100, Math.max(0, ((now - startAt) / duration) * 100)),
    remainingDays: Math.max(0, Math.ceil((endAt - now) / MillisecondsPerDay)),
    startAt,
  }
}

function CreditUsageChart({
  buckets,
  emptyLabel,
  locale,
  unitLabel,
}: {
  buckets: CreditUsageBucket[]
  emptyLabel: string
  locale: string
  unitLabel: string
}): ReactElement {
  const maxObserved = Math.max(0, ...buckets.map((bucket) => bucket.credits))
  const maxCredits = maxObserved === 0 ? 600 : Math.max(100, Math.ceil(maxObserved / 100) * 100)
  const plotWidth = UsageChartWidth - UsageChartInset.left - UsageChartInset.right
  const plotHeight = UsageChartHeight - UsageChartInset.top - UsageChartInset.bottom
  const divisor = Math.max(1, buckets.length - 1)
  const points = buckets.map((bucket, index) => ({
    x: UsageChartInset.left + (index / divisor) * plotWidth,
    y: UsageChartInset.top + plotHeight - (bucket.credits / maxCredits) * plotHeight,
  }))
  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ')
  const areaPath = `${linePath} L ${UsageChartInset.left + plotWidth} ${UsageChartInset.top + plotHeight} L ${UsageChartInset.left} ${UsageChartInset.top + plotHeight} Z`
  const visibleLabelIndexes = new Set([0, 3, 6, 9, buckets.length - 1])

  return (
    <div className={styles.chartFrame}>
      <svg
        className={styles.chart}
        viewBox={`0 0 ${UsageChartWidth} ${UsageChartHeight}`}
        role="img"
        aria-label={unitLabel}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = UsageChartInset.top + plotHeight - ratio * plotHeight
          return (
            <g key={ratio}>
              <line
                className={styles.chartGridLine}
                x1={UsageChartInset.left}
                x2={UsageChartWidth - UsageChartInset.right}
                y1={y}
                y2={y}
              />
              <text
                className={styles.chartAxisText}
                x={UsageChartInset.left - 11}
                y={y + 4}
                textAnchor="end"
              >
                {Math.round(maxCredits * ratio).toLocaleString(locale)}
              </text>
            </g>
          )
        })}
        {maxObserved > 0 && <path className={styles.chartArea} d={areaPath} />}
        {maxObserved > 0 && <path className={styles.chartLine} d={linePath} />}
        {buckets.map((bucket, index) => {
          if (!visibleLabelIndexes.has(index)) return null
          const x = UsageChartInset.left + (index / divisor) * plotWidth
          return (
            <text
              key={bucket.key}
              className={styles.chartAxisText}
              x={x}
              y={UsageChartHeight - 8}
              textAnchor={index === 0 ? 'start' : index === buckets.length - 1 ? 'end' : 'middle'}
            >
              {bucket.label}
            </text>
          )
        })}
      </svg>
      {maxObserved === 0 && <span className={styles.chartEmpty}>{emptyLabel}</span>}
    </div>
  )
}

export default function AccountUsagePage(): ReactElement {
  const { locale, t } = useI18n()
  const { state, refresh, getModelBilling, openAccountPage } = useCloudAccount()
  const [billing, setBilling] = useState<Nullable<CloudModelBillingSummary>>(null)
  const [billingLoading, setBillingLoading] = useState(false)
  const [topUpsExpanded, setTopUpsExpanded] = useState(false)
  const [now] = useState(Date.now)

  const loadBilling = useCallback(async (): Promise<void> => {
    if (state.status !== 'ready') return
    setBillingLoading(true)
    try {
      setBilling(await getModelBilling({ limit: 40 }))
    } catch (error) {
      Log.tag('cloud-model-billing').warn('Failed to load model billing', error)
    } finally {
      setBillingLoading(false)
    }
  }, [getModelBilling, state.status])

  useEffect(() => {
    void loadBilling()
  }, [loadBilling])

  const usageBuckets = useMemo(
    () => buildCreditUsageBuckets(billing?.usage ?? [], now, locale),
    [billing?.usage, locale, now]
  )

  if (state.status === 'loading')
    return (
      <main className={styles.statePage}>
        <ArrowsClockwiseIcon className={styles.spinningIcon} size={24} />
        <p>{t('account.loading')}</p>
      </main>
    )

  if (state.status !== 'ready')
    return (
      <main className={styles.statePage}>
        <div className={styles.stateIcon}>
          <UserCircleIcon size={28} />
        </div>
        <h1>{t('account.usageTitle')}</h1>
        <p>
          {state.status === 'signed-out'
            ? t('account.signedOutDescription')
            : t('account.unavailableDescription')}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          <ArrowsClockwiseIcon size={15} />
          {t('account.refresh')}
        </Button>
      </main>
    )

  const { snapshot } = state
  const entitlementPeriod = resolveEntitlementPeriod(
    snapshot.software,
    now,
    snapshot.account.registeredAt
  )
  const usage = billing?.usage ?? []
  const topUps = billing?.topUps ?? []
  const visibleTopUps = topUpsExpanded ? topUps : topUps.slice(0, 2)
  const campaignNotice =
    snapshot.campaign?.promotionalPricingEndsAt
      ? snapshot.campaign.phase === 'free-access' && snapshot.campaign.freeAccessEndsAt
        ? t('account.campaignFreeAccess', {
            freeAccessEndsAt: formatAccountDate(locale, snapshot.campaign.freeAccessEndsAt),
            promotionalPricingEndsAt: formatAccountDate(
              locale,
              snapshot.campaign.promotionalPricingEndsAt
            ),
          })
        : snapshot.campaign.phase === 'promotional-pricing'
          ? t('account.campaignPromotionalPricing', {
              promotionalPricingEndsAt: formatAccountDate(
                locale,
                snapshot.campaign.promotionalPricingEndsAt
              ),
            })
          : null
      : null

  return (
    <main className={styles.root}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div>
            <div className={styles.titleRow}>
              <h1>{t('account.usageTitle')}</h1>
              {state.isPreview && <Badge variant="outline">{t('account.previewData')}</Badge>}
            </div>
            <p>{t('account.usageSubtitle')}</p>
          </div>
          <div className={styles.headerActions}>
            <Button variant="ghost" size="sm" onClick={() => void refresh()}>
              <ArrowsClockwiseIcon size={15} />
              {t('account.refresh')}
            </Button>
            <Button
              variant="link"
              size="sm"
              onClick={() => void openAccountPage('manageSubscription')}
            >
              {t('account.manageSubscription')}
              <ArrowSquareOutIcon size={14} />
            </Button>
          </div>
        </header>

        <section className={styles.planSection}>
          <div className={styles.planSummary}>
            <div className={styles.planName}>
              <strong>{snapshot.software.offerLabel}</strong>
              <Badge className={styles.statusBadge} variant="secondary">
                {t(`account.status.${snapshot.software.status}`)}
              </Badge>
            </div>
            {entitlementPeriod ? (
              <>
                <span className={styles.planDivider} aria-hidden="true" />
                <span>
                  {t('account.accessValidUntil', {
                    date: formatAccountDate(
                      locale,
                      new Date(entitlementPeriod.endAt).toISOString()
                    ),
                  })}
                </span>
                <span className={styles.planDivider} aria-hidden="true" />
                <span className={styles.remainingDays}>
                  {t('account.remainingDays', { count: entitlementPeriod.remainingDays })}
                </span>
              </>
            ) : (
              <span className={styles.accessDescription}>
                {resolveAccessDescription(snapshot.software, locale, t)}
              </span>
            )}
          </div>

          {campaignNotice && <p className={styles.campaignNotice}>{campaignNotice}</p>}

          {entitlementPeriod && (
            <>
              <div className={styles.planProgress} aria-hidden="true">
                <span
                  style={
                    {
                      '--account-period-progress': `${entitlementPeriod.progress}%`,
                    } as CSSProperties
                  }
                />
              </div>
              <div className={styles.planDates}>
                <span>
                  {t('account.periodStart', {
                    date: formatAccountDate(
                      locale,
                      new Date(entitlementPeriod.startAt).toISOString()
                    ),
                  })}
                </span>
                <span>
                  {t('account.periodEnd', {
                    date: formatAccountDate(
                      locale,
                      new Date(entitlementPeriod.endAt).toISOString()
                    ),
                  })}
                </span>
              </div>
            </>
          )}
        </section>

        <section className={styles.creditsSection}>
          <h2>{t('account.velarBillingTitle')}</h2>
          <span className={styles.balanceLabel}>{t('account.modelBalance')}</span>
          <strong className={styles.balanceValue}>
            {(billing?.balanceCredits ?? 0).toLocaleString(locale)}
          </strong>
          <div className={styles.creditMetrics}>
            <span>
              {t('account.totalTopUp')}
              <strong>{(billing?.totalPurchasedCredits ?? 0).toLocaleString(locale)}</strong>
            </span>
            <span>
              {t('account.totalModelCost')}
              <strong>{(billing?.totalCreditsUsed ?? 0).toLocaleString(locale)}</strong>
            </span>
            <span>
              {t('account.totalCharged')}
              <strong>{usage.length.toLocaleString(locale)}</strong>
            </span>
          </div>
        </section>

        <section className={styles.trendSection}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitle}>
              <h2>{t('account.usageTrend')}</h2>
              <span>{t('account.recentDays', { count: UsageChartDays })}</span>
            </div>
            <span className={styles.chartLegend}>
              <i aria-hidden="true" />
              {t('account.dailyUsage')}
            </span>
          </div>
          <CreditUsageChart
            buckets={usageBuckets}
            emptyLabel={t('account.noHostedUsage')}
            locale={locale}
            unitLabel={t('account.usageTrend')}
          />
        </section>

        <section className={styles.recordsSection}>
          <div className={styles.recordsHeading}>
            <h2>{t('account.topUpHistory')}</h2>
          </div>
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
                    <td colSpan={3} className={styles.emptyUsage}>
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
          <p>{t('account.websiteOnlyNotice')}</p>
          <span>
            {t('account.lastUpdated', {
              date: formatAccountDate(locale, snapshot.updatedAt),
            })}
          </span>
        </footer>
      </div>
    </main>
  )
}
