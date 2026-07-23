import { type CSSProperties, type ReactElement, useEffect, useMemo, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  CheckCircleIcon,
  DownloadSimpleIcon,
  TicketIcon,
  UserCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import { isEmpty,Log } from '@velaros/core'
import type { CloudModelBillingSummary } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'

import { RedeemCodeDialog } from '@components/account/RedeemCodeDialog'
import { SupportDialog } from '@components/account/SupportDialog'
import {
  checkDesktopUpdates,
  downloadDesktopUpdate,
  useDesktopUpdateState,
} from '@hooks/app/useDesktopUpdate'
import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { getPagePath } from '@utils/app/layout.utils'
import { usePetRealtimeUsageSessions } from '@/features/pet/petRealtimeUsage'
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
  const { state, refresh, getModelBilling, openAccountPage } = useCloudAccount()
  const { catalog: pricingCatalog } = useModelPricing()
  const sessions = useChatStore((store) => store.chat.sessions)
  const hydrated = useChatStore((store) => store.diskSessionHydrated)
  const [now] = useState(Date.now)
  const [redeemCodeOpen, setRedeemCodeOpen] = useState(false)
  const [supportOpen, setSupportOpen] = useState(false)
  const [billingState, setBillingState] =
    useState<Nullable<{ accountId: string; summary: CloudModelBillingSummary }>>(null)
  const [billingLoading, setBillingLoading] = useState(false)
  const [manualUpdateCheck, setManualUpdateCheck] = useState<'idle' | 'current' | 'error'>('idle')
  const desktopUpdate = useDesktopUpdateState()
  const accountId = state.status === 'ready' ? state.snapshot.account.id : undefined
  const realtimeUsageSessions = usePetRealtimeUsageSessions(accountId)

  useEffect(() => {
    if (!accountId) return
    let active = true
    setBillingLoading(true)
    void getModelBilling({ limit: 100 })
      .then((summary) => {
        if (active) setBillingState({ accountId, summary })
      })
      .catch((error) => {
        Log.tag('ProfilePage').caught('load model billing failed', error)
      })
      .finally(() => {
        if (active) setBillingLoading(false)
      })
    return () => {
      active = false
    }
  }, [accountId, getModelBilling])

  const updateChannelLabel = import.meta.env.DEV
    ? t('account.profileUpdateChannelDevelopment')
    : desktopUpdate.channel === 'canary'
      ? t('account.profileUpdateChannelCanary')
      : t('account.profileUpdateChannelStable')
  const desktopVersionLabel = desktopUpdate.currentVersion
    ? `v${desktopUpdate.currentVersion} ${updateChannelLabel}`
    : updateChannelLabel
  const updateCheckDisabled =
    desktopUpdate.phase === 'checking' ||
    desktopUpdate.phase === 'downloading' ||
    desktopUpdate.phase === 'downloaded'
  const updateDownloadAvailable =
    !!desktopUpdate.targetVersion &&
    (desktopUpdate.phase === 'available' || desktopUpdate.phase === 'error')
  const updateStatus = (() => {
    switch (desktopUpdate.phase) {
      case 'checking':
        return t('account.profileUpdateChecking')
      case 'available':
        return t('account.profileUpdateAvailable', { version: desktopUpdate.targetVersion ?? '' })
      case 'downloading':
        return t('account.profileUpdateDownloading', {
          percent: Math.round(desktopUpdate.percent ?? 0),
        })
      case 'downloaded':
        return t('account.profileUpdateDownloaded', { version: desktopUpdate.targetVersion ?? '' })
      case 'error':
        return desktopUpdate.targetVersion
          ? t('sidebar.updateRetryLabel', { version: desktopUpdate.targetVersion })
          : t('account.profileUpdateCheckFailed')
      default:
        return manualUpdateCheck === 'current'
          ? t('account.profileUpdateCurrent')
          : manualUpdateCheck === 'error'
            ? t('account.profileUpdateCheckFailed')
            : t('account.profileUpdateChannelHint')
    }
  })()

  const checkForUpdates = (): void => {
    setManualUpdateCheck('idle')
    void checkDesktopUpdates()
      .then((nextState) => {
        setManualUpdateCheck(nextState.phase === 'idle' ? 'current' : 'idle')
      })
      .catch((error) => {
        Log.tag('ProfilePage').caught('manual Desktop update check failed', error)
        setManualUpdateCheck('error')
      })
  }

  const downloadUpdate = (): void => {
    void downloadDesktopUpdate().catch((error) => {
      Log.tag('ProfilePage').caught('manual Desktop update download failed', error)
    })
  }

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
        sessions: [...sessions, ...realtimeUsageSessions],
        selection: { mode: 'month', anchorDate: formatLocalDateInput(now) },
        locale,
        minimumDate,
        now,
        pricingCatalog,
      }),
    [locale, minimumDate, now, pricingCatalog, realtimeUsageSessions, sessions]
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
          <span>{t('account.profileDesktopVersion')}</span>
          <strong>{desktopVersionLabel}</strong>
          <small>{updateStatus}</small>
        </div>
        <div className={styles.stateActions}>
          {updateDownloadAvailable ? (
            <Button
              variant="outline"
              size="sm"
              title={updateStatus}
              aria-label={updateStatus}
              onClick={downloadUpdate}
            >
              <DownloadSimpleIcon size={15} weight="bold" />
              <span>v{desktopUpdate.targetVersion}</span>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={updateCheckDisabled}
              onClick={checkForUpdates}
            >
              <ArrowsClockwiseIcon
                className={styles.updateCheckIcon}
                data-spinning={desktopUpdate.phase === 'checking'}
                size={15}
              />
              {desktopUpdate.phase === 'checking'
                ? t('account.profileUpdateCheckingAction')
                : t('account.profileCheckForUpdates')}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <ArrowsClockwiseIcon size={15} />
            {t('account.refresh')}
          </Button>
        </div>
      </main>
    )

  const entitlementDate =
    snapshot.software.updatesUntil ?? snapshot.software.validUntil ?? snapshot.software.renewsAt
  const entitlementSummary = entitlementDate
    ? `${t('account.profileEntitlementDate')} ${formatAccountDate(locale, entitlementDate)}`
    : snapshot.software.accessKind === 'lifetime'
      ? t('account.lifetimeAccess')
      : t('account.profileSoftwareAccess')
  const registeredAt = snapshot.account.registeredAt
  const billing = billingState?.accountId === snapshot.account.id ? billingState.summary : null
  const formatCredits = (value: number | undefined): string => {
    if (billingLoading && !billing) return '…'
    return t('account.profileCreditsValue', {
      value: typeof value === 'number' ? value.toLocaleString(locale) : '—',
    })
  }
  const monthCreditsUsed = billing?.usage.reduce((total, item) => {
    const createdAt = Date.parse(item.createdAt)
    return item.status === 'settled' &&
      Number.isFinite(createdAt) &&
      createdAt >= overview.startAt &&
      createdAt <= overview.endAt
      ? total + item.creditsUsed
      : total
  }, 0)
  const maximumBucketTokens = Math.max(0, ...overview.buckets.map((bucket) => bucket.totalTokens))
  const activityBuckets = isEmpty(overview.buckets)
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
    },
    {
      key: 'plugins',
      enabled: true,
      label: t('account.profilePluginMarketplace'),
    },
    {
      key: 'experimental',
      enabled: !!snapshot.account.official || !!snapshot.account.administrator,
      label: t('account.profileExperimental'),
    },
  ]
  return (
    <main className={styles.root}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.titleRow}>
            <h1>{t('account.profileTitle')}</h1>
            {isPreview && <Badge variant="outline">{t('account.previewData')}</Badge>}
          </div>
          <div className={styles.headerActions}>
            {updateDownloadAvailable ? (
              <Button
                variant="outline"
                size="sm"
                title={updateStatus}
                aria-label={updateStatus}
                onClick={downloadUpdate}
              >
                <DownloadSimpleIcon size={15} weight="bold" />
                <span>v{desktopUpdate.targetVersion}</span>
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                title={updateStatus}
                disabled={updateCheckDisabled}
                onClick={checkForUpdates}
              >
                <ArrowsClockwiseIcon
                  className={styles.updateCheckIcon}
                  data-spinning={desktopUpdate.phase === 'checking'}
                  size={15}
                />
                {desktopUpdate.phase === 'checking'
                  ? t('account.profileUpdateCheckingAction')
                  : t('account.profileCheckForUpdates')}
              </Button>
            )}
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
            <span>{entitlementSummary}</span>
          </div>
          <div>
            <strong>
              {formatMoneyFromMicros(
                locale,
                snapshot.api.currency,
                snapshot.api.totalRemainingMicros
              )}{' '}
              / {formatCredits(billing?.balanceCredits)}
            </strong>
            <span>{t('account.profileModelBalance')}</span>
          </div>
          <div>
            <strong>{registeredAt ? formatAccountDate(locale, registeredAt) : '—'}</strong>
            <span>{t('account.profileJoinedAt')}</span>
          </div>
          <div>
            <strong>{desktopVersionLabel}</strong>
            <span>{t('account.profileDesktopVersion')}</span>
          </div>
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
                  {t('account.profileMonthCostCredits')}
                  <strong>
                    {overview.hasUnpricedUsage ? '—' : formatEstimatedUsd(overview.costUsd)} /{' '}
                    {formatCredits(monthCreditsUsed)}
                  </strong>
                </span>
              </div>
              {!hydrated && <p className={styles.loadingHint}>{t('account.loading')}</p>}
            </div>
          </section>

          <section className={styles.entitlementSection}>
            <div className={styles.sectionHeader}>
              <h3>{t('account.profileEntitlements')}</h3>
            </div>
            <div className={styles.featureList}>
              {featureRows.map((feature) => (
                <div key={feature.key} className={styles.featureRow}>
                  <strong>{feature.label}</strong>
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
              <Button variant="outline" size="sm" onClick={() => setSupportOpen(true)}>
                <ChatCircleTextIcon size={15} />
                {t('account.menuFeedback')}
              </Button>
            </div>
          </section>
        </div>
      </div>

      <RedeemCodeDialog open={redeemCodeOpen} onOpenChange={setRedeemCodeOpen} />
      <SupportDialog open={supportOpen} onOpenChange={setSupportOpen} />
    </main>
  )
}
