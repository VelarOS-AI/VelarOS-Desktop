import { type CSSProperties, type ReactElement, useMemo, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  ChartLineUpIcon,
  CheckCircleIcon,
  GearSixIcon,
  TicketIcon,
  UserCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import type { DesktopUpdateChannel } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'

import { RedeemCodeDialog } from '@components/account/RedeemCodeDialog'
import { setDesktopUpdateChannel, useDesktopUpdateState } from '@hooks/app/useDesktopUpdate'
import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { getPagePath } from '@utils/app/layout.utils'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { formatAccountDate } from '@/runtime/account/cloudAccountModel'
import { useModelPricing } from '@/runtime/pricing/ModelPricingContext'

import { buildTokenUsageOverview, formatLocalDateInput } from './tokenUsagePage.model'

import styles from './ProfilePage.module.css'

function formatCompactNumber(locale: string, value: number): string {
  const unit = value >= 1_000_000 ? 'M' : value >= 1_000 ? 'K' : ''
  const divisor = unit === 'M' ? 1_000_000 : unit === 'K' ? 1_000 : 1
  return `${new Intl.NumberFormat(locale, {
    maximumFractionDigits: unit === 'M' ? 2 : unit === 'K' ? 1 : 0,
  }).format(value / divisor)}${unit}`
}

function formatMoneyFromMicros(locale: string, currency: string, micros: number): string {
  const normalizedCurrency = currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/u.test(normalizedCurrency))
    return `${(micros / 1_000_000).toFixed(2)} ${currency}`

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: normalizedCurrency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000)
}

function formatEstimatedUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export default function ProfilePage(): ReactElement {
  const navigate = useNavigate()
  const { locale, t } = useI18n()
  const { state, refresh, openAccountPage } = useCloudAccount()
  const { catalog: pricingCatalog } = useModelPricing()
  const sessions = useChatStore((store) => store.chat.sessions)
  const hydrated = useChatStore((store) => store.diskSessionHydrated)
  const [now] = useState(Date.now)
  const [redeemCodeOpen, setRedeemCodeOpen] = useState(false)
  const [updateChannelChanging, setUpdateChannelChanging] = useState(false)
  const [updateChannelError, setUpdateChannelError] = useState(false)
  const desktopUpdate = useDesktopUpdateState()

  const snapshot = state.status === 'ready' ? state.snapshot : null
  const isPreview = state.status === 'ready' && state.isPreview
  const registeredTimestamp = snapshot?.account.registeredAt
    ? Date.parse(snapshot.account.registeredAt)
    : Number.NaN
  const minimumDate = Number.isFinite(registeredTimestamp)
    ? formatLocalDateInput(Math.min(registeredTimestamp, now))
    : undefined
  const overview = useMemo(
    () =>
      buildTokenUsageOverview({
        sessions,
        selection: { mode: 'month', anchorDate: formatLocalDateInput(now) },
        locale,
        minimumDate,
        now,
        pricingCatalog,
      }),
    [locale, minimumDate, now, pricingCatalog, sessions]
  )

  if (state.status === 'loading')
    return (
      <main className={styles.statePage}>
        <ArrowsClockwiseIcon className={styles.spinningIcon} size={24} />
        <p>{t('account.loading')}</p>
      </main>
    )

  if (!snapshot)
    return (
      <main className={styles.statePage}>
        <span className={styles.stateIcon}>
          <UserCircleIcon size={28} />
        </span>
        <h1>{t('account.profileTitle')}</h1>
        <p>
          {state.status === 'signed-out'
            ? t('account.signedOutDescription')
            : t('account.unavailableDescription')}
        </p>
        <div className={styles.stateVersionMeta}>
          <span>{t('account.profileCurrentVersion')}</span>
          <strong>{desktopUpdate.currentVersion ? `v${desktopUpdate.currentVersion}` : '—'}</strong>
          <small>{t('account.profileVersionNumber')}</small>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          <ArrowsClockwiseIcon size={15} />
          {t('account.refresh')}
        </Button>
      </main>
    )

  const entitlementDate =
    snapshot.software.updatesUntil ?? snapshot.software.validUntil ?? snapshot.software.renewsAt
  const registeredAt = snapshot.account.registeredAt
  const maximumBucketTokens = Math.max(0, ...overview.buckets.map((bucket) => bucket.totalTokens))
  const activityBuckets = overview.buckets.isEmpty
    ? []
    : [
        overview.buckets[0],
        overview.buckets[Math.floor((overview.buckets.length - 1) / 2)],
        overview.buckets.at(-1) ?? overview.buckets[0],
      ]
  const featureRows = [
    {
      key: 'workbench',
      enabled: true,
      label: t('account.profileWorkbench'),
      description: t('account.profileWorkbenchDescription'),
    },
    {
      key: 'plugins',
      enabled: true,
      label: t('account.profilePluginMarketplace'),
      description: t('account.profilePluginMarketplaceDescription'),
    },
    {
      key: 'experimental',
      enabled: !!snapshot.account.official || !!snapshot.account.administrator,
      label: t('account.profileExperimental'),
      description: t('account.profileExperimentalDescription'),
    },
  ]
  const canUsePreviewChannel =
    !!snapshot.account.official ||
    !!snapshot.account.administrator ||
    desktopUpdate.channel === 'canary'

  const changeUpdateChannel = (channel: DesktopUpdateChannel): void => {
    setUpdateChannelChanging(true)
    setUpdateChannelError(false)
    void setDesktopUpdateChannel(channel)
      .catch((error) => {
        Log.tag('ProfilePage').caught('change Desktop update channel failed', error)
        setUpdateChannelError(true)
      })
      .finally(() => setUpdateChannelChanging(false))
  }

  return (
    <main className={styles.root}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.titleRow}>
            <h1>{t('account.profileTitle')}</h1>
            {isPreview && <Badge variant="outline">{t('account.previewData')}</Badge>}
          </div>
          <div className={styles.headerActions}>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              <ArrowsClockwiseIcon size={15} />
              {t('account.refresh')}
            </Button>
            <Button size="sm" onClick={() => void openAccountPage('manageSubscription')}>
              {t('account.profileManageSubscription')}
              <ArrowSquareOutIcon size={14} />
            </Button>
          </div>
        </header>

        <section className={styles.identity}>
          <span className={styles.avatar}>{snapshot.account.initials}</span>
          <h2>{snapshot.account.displayName}</h2>
          <div className={styles.identityMeta}>
            <span>{snapshot.account.email}</span>
            <span aria-hidden="true">·</span>
            <Badge variant="secondary">{snapshot.software.offerLabel}</Badge>
          </div>
        </section>

        <section className={styles.summary} aria-label={t('account.profileSummary')}>
          <div>
            <strong>{t(`account.status.${snapshot.software.status}`)}</strong>
            <span>{t('account.profileSoftwareAccess')}</span>
          </div>
          <div>
            <strong>
              {entitlementDate
                ? formatAccountDate(locale, entitlementDate)
                : snapshot.software.accessKind === 'lifetime'
                  ? t('account.lifetimeAccess')
                  : '—'}
            </strong>
            <span>{t('account.profileEntitlementDate')}</span>
          </div>
          <div>
            <strong>
              {formatMoneyFromMicros(
                locale,
                snapshot.api.currency,
                snapshot.api.totalRemainingMicros
              )}
            </strong>
            <span>{t('account.profileModelBalance')}</span>
          </div>
          <div>
            <strong>{registeredAt ? formatAccountDate(locale, registeredAt) : '—'}</strong>
            <span>{t('account.profileJoinedAt')}</span>
          </div>
        </section>

        <section className={styles.desktopVersionPanel}>
          <div className={styles.desktopVersionIdentity}>
            <span>{t('account.profileDesktopVersion')}</span>
            <strong>{t('account.profileCurrentVersion')}</strong>
          </div>
          <div className={styles.desktopVersionNumber}>
            <strong>
              {desktopUpdate.currentVersion ? `v${desktopUpdate.currentVersion}` : '—'}
            </strong>
            <span>{t('account.profileVersionNumber')}</span>
          </div>
          <label className={styles.updateChannelField}>
            <span>{t('account.profileUpdateChannel')}</span>
            <select
              value={desktopUpdate.channel}
              disabled={updateChannelChanging}
              onChange={(event) => changeUpdateChannel(event.target.value as DesktopUpdateChannel)}
            >
              <option value="stable">{t('account.profileUpdateChannelStable')}</option>
              <option value="beta">{t('account.profileUpdateChannelBeta')}</option>
              {canUsePreviewChannel && (
                <option value="canary">{t('account.profileUpdateChannelCanary')}</option>
              )}
            </select>
          </label>
          <p data-error={updateChannelError}>
            {updateChannelError
              ? t('account.profileUpdateChannelFailed')
              : t('account.profileUpdateChannelHint')}
          </p>
        </section>

        <div className={styles.contentGrid}>
          <section className={styles.usageSection}>
            <div className={styles.sectionHeader}>
              <h3>{t('account.profileThisMonth')}</h3>
              <button type="button" onClick={() => navigate(getPagePath('token-usage'))}>
                {t('account.profileViewUsage')}
                <ChartLineUpIcon size={14} />
              </button>
            </div>

            <div className={styles.activityPanel}>
              <div
                className={styles.activityBars}
                aria-label={t('account.profileActivityChart')}
                data-empty={overview.totalTokens === 0}
              >
                {overview.buckets.map((bucket) => {
                  const level =
                    maximumBucketTokens > 0
                      ? Math.max(8, (bucket.totalTokens / maximumBucketTokens) * 100)
                      : 8
                  return (
                    <span
                      key={bucket.key}
                      className={styles.activityBar}
                      data-active={bucket.totalTokens > 0}
                      title={`${bucket.label}: ${formatCompactNumber(locale, bucket.totalTokens)} Token`}
                      style={{ '--profile-usage-level': `${level}%` } as CSSProperties}
                    />
                  )
                })}
              </div>
              <div className={styles.activityDates}>
                {activityBuckets.map((bucket, index) => (
                  <span key={`${bucket.key}-${index}`}>{bucket.shortLabel}</span>
                ))}
              </div>
              <div className={styles.usageMetrics}>
                <span>
                  {t('account.profileMonthTokens')}
                  <strong>{formatCompactNumber(locale, overview.totalTokens)}</strong>
                </span>
                <span>
                  {t('account.tokenUsageInputOutput')}
                  <strong>
                    {formatCompactNumber(locale, overview.inputTokens)} /{' '}
                    {formatCompactNumber(locale, overview.outputTokens)}
                  </strong>
                </span>
                <span>
                  {t('account.tokenUsageEstimatedCost')}
                  <strong>
                    {overview.hasUnpricedUsage ? '—' : formatEstimatedUsd(overview.costUsd)}
                  </strong>
                </span>
              </div>
              {!hydrated && <p className={styles.loadingHint}>{t('account.loading')}</p>}
            </div>
          </section>

          <section className={styles.entitlementSection}>
            <div className={styles.sectionHeader}>
              <h3>{t('account.profileEntitlements')}</h3>
              <span>{t('account.currentPlan')}</span>
            </div>
            <div className={styles.featureList}>
              {featureRows.map((feature) => (
                <div key={feature.key} className={styles.featureRow}>
                  <div>
                    <strong>{feature.label}</strong>
                    <span>{feature.description}</span>
                  </div>
                  <span className={styles.featureStatus} data-enabled={feature.enabled}>
                    {feature.enabled ? <CheckCircleIcon size={14} /> : <XCircleIcon size={14} />}
                    {feature.enabled
                      ? t('account.profileEnabled')
                      : t('account.profileUnavailable')}
                  </span>
                </div>
              ))}
            </div>
            <div className={styles.accountActions}>
              <Button variant="outline" size="sm" onClick={() => setRedeemCodeOpen(true)}>
                <TicketIcon size={15} />
                {t('account.menuRedeemCode')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => navigate(getPagePath('settings'))}>
                <GearSixIcon size={15} />
                {t('account.profileAccountSettings')}
              </Button>
            </div>
          </section>
        </div>
      </div>

      <RedeemCodeDialog open={redeemCodeOpen} onOpenChange={setRedeemCodeOpen} />
    </main>
  )
}
