import type { ReactElement } from 'react'
import { ArrowSquareOutIcon, ArrowsClockwiseIcon, UserCircleIcon } from '@phosphor-icons/react'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  formatAccountCurrency,
  formatAccountDate,
  getIncludedUsagePercent,
  openVelarOSAccountUrl,
  type SoftwareEntitlementSnapshot,
} from '@/runtime/account/cloudAccountModel'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Progress } from '@velaros/ui/primitives/display/Progress'

import styles from './AccountUsagePage.module.css'

function resolveAccessDescription(
  software: SoftwareEntitlementSnapshot,
  locale: string,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (software.accessKind === 'lifetime') return t('account.lifetimeAccess')
  if (software.accessKind === 'activation-code' && software.validUntil) {
    return t('account.activationCodeUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  }
  if (software.renewsAt) {
    return t('account.renewsOn', { date: formatAccountDate(locale, software.renewsAt) })
  }
  return t('account.activeAccess')
}

export default function AccountUsagePage(): ReactElement {
  const { locale, t } = useI18n()
  const { state, refresh } = useCloudAccount()

  if (state.status === 'loading') {
    return (
      <main className={styles.statePage}>
        <ArrowsClockwiseIcon className={styles.spinningIcon} size={24} />
        <p>{t('account.loading')}</p>
      </main>
    )
  }

  if (state.status !== 'ready') {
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
  }

  const { snapshot } = state
  const includedUsagePercent = getIncludedUsagePercent(snapshot.api.included)
  const includedRemaining = formatAccountCurrency(
    locale,
    snapshot.api.currency,
    snapshot.api.included.remainingMicros
  )
  const includedLimit = formatAccountCurrency(
    locale,
    snapshot.api.currency,
    snapshot.api.included.limitMicros ?? 0
  )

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
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            <ArrowsClockwiseIcon size={15} />
            {t('account.refresh')}
          </Button>
        </header>

        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>{t('account.currentPlan')}</h2>
            <Button
              variant="link"
              size="sm"
              onClick={() => openVelarOSAccountUrl(snapshot.links.manageSubscription)}
            >
              {t('account.manageSubscription')}
              <ArrowSquareOutIcon size={14} />
            </Button>
          </div>
          <div className={styles.planRow}>
            <div>
              <div className={styles.planName}>
                <strong>{snapshot.software.offerLabel}</strong>
                <Badge variant="secondary">{t(`account.status.${snapshot.software.status}`)}</Badge>
              </div>
              <p>{resolveAccessDescription(snapshot.software, locale, t)}</p>
              {snapshot.software.updatesUntil && (
                <p>
                  {t('account.updatesUntil', {
                    date: formatAccountDate(locale, snapshot.software.updatesUntil),
                  })}
                </p>
              )}
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>{t('account.apiBalance')}</h2>
            <Button
              variant="link"
              size="sm"
              onClick={() => openVelarOSAccountUrl(snapshot.links.topUpApiBalance)}
            >
              {t('account.topUpApiBalance')}
              <ArrowSquareOutIcon size={14} />
            </Button>
          </div>

          <div className={styles.balanceRow}>
            <span>{t('account.totalBalance')}</span>
            <strong>
              {formatAccountCurrency(
                locale,
                snapshot.api.currency,
                snapshot.api.totalRemainingMicros
              )}
            </strong>
          </div>

          <div className={styles.usageBlock}>
            <div className={styles.usageLabels}>
              <span>{t('account.includedBalance')}</span>
              <span>
                {t('account.remainingOf', {
                  remaining: includedRemaining,
                  total: includedLimit,
                })}
              </span>
            </div>
            <Progress value={includedUsagePercent} size="sm" />
            {snapshot.api.included.resetsAt && (
              <p>
                {t('account.resetsOn', {
                  date: formatAccountDate(locale, snapshot.api.included.resetsAt),
                })}
              </p>
            )}
          </div>

          <div className={styles.balanceBreakdown}>
            <span>
              {t('account.purchasedBalance')}
              <strong>
                {formatAccountCurrency(
                  locale,
                  snapshot.api.currency,
                  snapshot.api.purchased.remainingMicros
                )}
              </strong>
            </span>
            <span>
              {t('account.promotionalBalance')}
              <strong>
                {formatAccountCurrency(
                  locale,
                  snapshot.api.currency,
                  snapshot.api.promotional.remainingMicros
                )}
              </strong>
            </span>
          </div>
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
