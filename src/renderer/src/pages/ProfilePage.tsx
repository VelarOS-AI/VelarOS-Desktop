import { type CSSProperties, type ReactElement, useEffect, useMemo, useState } from 'react'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut'
import { ChartLineUpIcon } from '@phosphor-icons/react/dist/csr/ChartLineUp'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { CoinsIcon } from '@phosphor-icons/react/dist/csr/Coins'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import type { CloudAccountPageTarget, CloudAccountRewardsSnapshot } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Badge } from '@velaros-ai/ui/primitives/display/Badge'
import { isEmpty, Log } from '@velaros-ai/velaros/core'

import { getDesktopModelProviderPreset } from '@shared/DesktopModelCatalog'
import { FeedbackDialog } from '@/components/FeedbackDialog'
import {
  checkDesktopUpdates,
  downloadDesktopUpdate,
  useDesktopUpdateState,
} from '@/hooks/app/useDesktopUpdate'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { useLocalCalendarDay } from '@/hooks/ui/useLocalCalendarDay'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { PagePathById } from '@/pages/registry/pageRegistry'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  formatAccountDate,
  getAuthorizedCloudManagedModels,
} from '@/runtime/account/cloudAccountModel'
import { useModelPricing } from '@/runtime/ModelPricingContext'
import { formatCompactTokenCount, formatUsageCost } from '@/utils/tokenUsagePresentation'

import { buildTokenUsageOverview, formatLocalDateInput } from './tokenUsagePage.model'

import styles from '@/styles/pages/ProfilePage.module.css'

export default function ProfilePage(): ReactElement {
  const navigate = useNavigate()
  const { locale, t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { state, refresh, getRewards, openAccountPage: requestAccountPage } = useCloudAccount()
  const { actions: chatActions } = useChatAppShell()
  const { catalog: pricingCatalog } = useModelPricing()
  const sessions = useChatStore((store) => store.chat.sessions)
  const hydrated = useChatStore((store) => store.diskSessionHydrated)
  const now = useLocalCalendarDay()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [rewards, setRewards] = useState<Nullable<CloudAccountRewardsSnapshot>>(null)
  const [inviteLinkCopied, setInviteLinkCopied] = useState(false)
  const [manualUpdateCheck, setManualUpdateCheck] = useState<'idle' | 'current' | 'error'>('idle')
  const desktopUpdate = useDesktopUpdateState()
  const timers = useTimerScope('ProfilePage')
  const accountId = state.status === 'ready' ? state.snapshot.account.id : undefined

  useEffect(() => {
    if (!accountId) {
      setRewards(null)
      return
    }
    let active = true
    void getRewards()
      .then((snapshot) => {
        if (active) setRewards(snapshot)
      })
      .catch((error) => {
        Log.tag('ProfilePage').caught('load account rewards failed', error)
      })
    return () => {
      active = false
    }
  }, [accountId, getRewards])

  useEffect(() => {
    if (!inviteLinkCopied) return
    const lease = timers.after(1800, () => setInviteLinkCopied(false))
    return () => lease.dispose()
  }, [inviteLinkCopied, timers])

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
    desktopUpdate.phase === 'retrying' ||
    desktopUpdate.phase === 'verifying' ||
    desktopUpdate.phase === 'preparing' ||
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
      case 'verifying':
        return t('sidebar.updateVerifyingLabel')
      case 'preparing':
        return t('sidebar.updatePreparingLabel')
      case 'retrying':
        return t('sidebar.updateRetryingLabel', { attempt: desktopUpdate.retryAttempt ?? 1 })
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
        messageLatest.current.error({
          title: tLatest.current('account.profileUpdateCheckFailed'),
          description: translateAppErrorMessage(locale, error),
        })
      })
  }

  const downloadUpdate = (): void => {
    void downloadDesktopUpdate().catch((error) => {
      Log.tag('ProfilePage').caught('manual Desktop update download failed', error)
      messageLatest.current.error({
        title: tLatest.current('account.profileUpdateCheckFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    })
  }

  const openAccountPage = (target: CloudAccountPageTarget): void => {
    void requestAccountPage(target).catch((error) => {
      Log.tag('ProfilePage').caught('open account page failed', error, { target })
      messageLatest.current.error({
        title: tLatest.current('browser.navigationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    })
  }

  const copyInviteLink = async (): Promise<void> => {
    const inviteUrl = rewards?.referral.inviteUrl
    if (!inviteUrl) return

    try {
      await navigator.clipboard.writeText(inviteUrl)
      setInviteLinkCopied(true)
    } catch (error) {
      setInviteLinkCopied(false)
      Log.tag('ProfilePage').caught('copy invite link failed', error)
    }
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
        sessions,
        selection: { mode: 'month' },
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

  const registeredAt = snapshot.account.registeredAt
  const managedModels = getAuthorizedCloudManagedModels(snapshot)
  const managedModelAuthorized = managedModels.length > 0
  const maximumBucketTokens = Math.max(0, ...overview.buckets.map((bucket) => bucket.totalTokens))
  const activityBuckets = isEmpty(overview.buckets)
    ? []
    : [
        overview.buckets[0],
        overview.buckets[Math.floor((overview.buckets.length - 1) / 2)],
        overview.buckets.at(-1) ?? overview.buckets[0],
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
            <Button size="sm" onClick={() => openAccountPage('manageDevices')}>
              {t('account.profileManageDevices')}
            </Button>
          </div>
        </header>

        <section className={styles.identity}>
          <span className={styles.avatar}>{snapshot.account.initials}</span>
          <h2>{snapshot.account.displayName}</h2>
          <div className={styles.identityMeta}>
            <span>{snapshot.account.email}</span>
          </div>
        </section>

        <section className={styles.summary} aria-label={t('account.profileSummary')}>
          <div>
            <strong>{t('account.profileSoftwareActivated')}</strong>
            <span>{t('account.profileSoftwareAccess')}</span>
          </div>
          <div data-model-authorized={managedModelAuthorized}>
            <strong>
              {managedModelAuthorized
                ? t('account.profileModelAuthorized')
                : t('account.profileModelUnauthorized')}
            </strong>
            <span>
              {managedModels.length > 0
                ? managedModels
                    .map((config) => getDesktopModelProviderPreset(config.providerId).label)
                    .join(' · ')
                : t('account.profileVelarModelAccess')}
            </span>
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

        {rewards && (
          <section className={styles.rewardsGrid}>
            <article className={styles.rewardCard} data-tour-id="profile-invite">
              <div className={styles.rewardCardHeader}>
                <UsersThreeIcon size={20} />
                <span>{t('account.profileReferral')}</span>
              </div>
              <strong>{t('account.profileInviteFriends')}</strong>
              <p>
                {t('account.profileReferralDescription', {
                  credits: rewards.referral.rewardCreditsPerRegistration,
                })}
              </p>
              <div className={styles.inviteLink}>
                <code>{rewards.referral.inviteUrl}</code>
                <Button variant="outline" size="sm" onClick={() => void copyInviteLink()}>
                  {inviteLinkCopied ? (
                    <CheckCircleIcon size={14} weight="fill" />
                  ) : (
                    <CopyIcon size={14} />
                  )}
                  <span aria-live="polite">
                    {t(
                      inviteLinkCopied
                        ? 'account.profileInviteLinkCopied'
                        : 'account.profileCopyInvite'
                    )}
                  </span>
                </Button>
              </div>
              <small>
                {t('account.profileReferralProgress', {
                  count: rewards.referral.registeredCount,
                  credits: rewards.referral.rewardedCredits,
                })}
              </small>
            </article>

            <article className={styles.rewardCard}>
              <div className={styles.rewardCardHeader}>
                <CoinsIcon size={20} />
                <span>{t('account.profileCredits')}</span>
                <button
                  className={styles.rewardWebsiteLink}
                  type="button"
                  onClick={() => openAccountPage('credits')}
                >
                  {t('account.profileViewCreditsOnWebsite')}
                  <ArrowSquareOutIcon size={13} />
                </button>
              </div>
              <strong className={styles.creditBalance}>
                {rewards.credits.balance.toLocaleString(locale)}
              </strong>
              <p>{t('account.profileCreditsPromise')}</p>
              <div className={styles.creditTotals}>
                <span>
                  {t('account.profileCreditsEarned')}
                  <strong>{rewards.credits.totalEarned.toLocaleString(locale)}</strong>
                </span>
                <span>
                  {t('account.profileCreditsUsed')}
                  <strong>{rewards.credits.totalUsed.toLocaleString(locale)}</strong>
                </span>
              </div>
            </article>
          </section>
        )}

        <div className={styles.contentGrid}>
          <section>
            <div className={styles.sectionHeader}>
              <h3>{t('account.profileThisMonth')}</h3>
              <button type="button" onClick={() => navigate(PagePathById['token-usage'])}>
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
                      title={`${bucket.label}: ${formatCompactTokenCount(locale, bucket.totalTokens)} Token`}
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
                  <strong>{formatCompactTokenCount(locale, overview.totalTokens)}</strong>
                </span>
                <span>
                  {t('account.tokenUsageInputOutput')}
                  <strong>
                    {formatCompactTokenCount(locale, overview.inputTokens)} /{' '}
                    {formatCompactTokenCount(locale, overview.outputTokens)}
                  </strong>
                </span>
                <span>
                  {t('account.profileEstimatedCost')}
                  <strong>{formatUsageCost(overview, t)}</strong>
                </span>
              </div>
              {hydrated && overview.unknownRequests > 0 && (
                <p className={styles.loadingHint} role="note">
                  {t('account.tokenUsageUnknownRequests', { count: overview.unknownRequests })}
                </p>
              )}
              {!hydrated && <p className={styles.loadingHint}>{t('account.loading')}</p>}
            </div>
          </section>

          <section>
            <div className={styles.sectionHeader}>
              <h3>{t('account.profileSoftwareBenefits')}</h3>
            </div>
            <div className={styles.softwareCard}>
              <span className={styles.softwareIcon} aria-hidden="true">
                <CheckCircleIcon size={22} weight="fill" />
              </span>
              <div>
                <strong>{t('account.profileSoftwareOpen')}</strong>
                <p>{t('account.profileSoftwareOpenDescription')}</p>
              </div>
            </div>
            <div className={styles.accountActions} data-tour-id="profile-feedback">
              <Button variant="outline" size="sm" onClick={() => setFeedbackOpen(true)}>
                <ChatCircleTextIcon size={15} />
                {t('account.menuFeedback')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!hydrated}
                onClick={() => {
                  chatActions.startNewChat({ initialInput: t('account.feedbackAgentPrompt') })
                  void navigate(PagePathById.chat)
                }}
              >
                <RobotIcon size={15} />
                {t('account.feedbackAgent')}
              </Button>
            </div>
          </section>
        </div>
      </div>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </main>
  )
}
