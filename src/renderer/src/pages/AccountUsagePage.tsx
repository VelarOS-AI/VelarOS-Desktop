import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  CoinsIcon,
  ReceiptIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'
import type { CloudModelBillingSummary } from '@velaros/core/types'
import { type ReactElement, useCallback, useEffect, useState } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  formatAccountDate,
  openVelarOSAccountUrl,
  type SoftwareEntitlementSnapshot,
} from '@/runtime/account/cloudAccountModel'

import styles from './AccountUsagePage.module.css'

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

export default function AccountUsagePage(): ReactElement {
  const { locale, t } = useI18n()
  const { state, refresh, getModelBilling } = useCloudAccount()
  const [billing, setBilling] = useState<Nullable<CloudModelBillingSummary>>(null)
  const [billingLoading, setBillingLoading] = useState(false)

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
            <div>
              <h2>{t('account.velarBillingTitle')}</h2>
              <p className={styles.sectionDescription}>{t('account.velarBillingDescription')}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openVelarOSAccountUrl(snapshot.links.topUpApiBalance)}
            >
              <CoinsIcon size={15} />
              {t('account.topUpNow')}
            </Button>
          </div>

          <div className={styles.billingMetrics}>
            <div>
              <span>{t('account.modelBalance')}</span>
              <strong>{(billing?.balanceCredits ?? 0).toLocaleString()}</strong>
            </div>
            <div>
              <span>{t('account.totalTopUp')}</span>
              <strong>{(billing?.totalPurchasedCredits ?? 0).toLocaleString()}</strong>
            </div>
            <div>
              <span>{t('account.totalModelCost')}</span>
              <strong>{(billing?.totalCreditsUsed ?? 0).toLocaleString()}</strong>
            </div>
            <div>
              <span>{t('account.totalCharged')}</span>
              <strong>{(billing?.usage.length ?? 0).toLocaleString()}</strong>
            </div>
          </div>

          <div className={styles.billingDisclosure}>
            <ReceiptIcon size={17} />
            <p>{t('account.billingDisclosure')}</p>
          </div>

          <div className={styles.usageHeader}>
            <strong>{t('account.usageDetails')}</strong>
          </div>

          <div className={styles.usageTableWrap}>
            <table className={styles.usageTable}>
              <thead>
                <tr>
                  <th>{t('account.usageTime')}</th>
                  <th>{t('account.usageModel')}</th>
                  <th>{t('account.usageCharged')}</th>
                </tr>
              </thead>
              <tbody>
                {billing?.usage.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      }).format(new Date(item.createdAt))}
                    </td>
                    <td>
                      <strong>{item.task ?? 'Velar'}</strong>
                    </td>
                    <td>
                      <strong>{item.creditsUsed.toLocaleString()}</strong>
                    </td>
                  </tr>
                ))}
                {!billingLoading && (billing?.usage.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={3} className={styles.emptyUsage}>
                      {t('account.noHostedUsage')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {billingLoading && (
              <div className={styles.billingLoading}>{t('account.loadingBilling')}</div>
            )}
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
