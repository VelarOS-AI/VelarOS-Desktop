import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  KeyIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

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
  if (software.accessKind === 'trial' && software.validUntil) return t('account.trialUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  if (
    (software.accessKind === 'activation-code' || software.accessKind === 'redeem-code') &&
    software.validUntil
  ) return t('account.redeemCodeUntil', {
      date: formatAccountDate(locale, software.validUntil),
    })
  if (software.renewsAt) return t('account.renewsOn', { date: formatAccountDate(locale, software.renewsAt) })
  return t('account.activeAccess')
}

export default function AccountUsagePage(): ReactElement {
  const { locale, t } = useI18n()
  const { state, refresh } = useCloudAccount()

  if (state.status === 'loading') return (
      <main className={styles.statePage}>
        <ArrowsClockwiseIcon className={styles.spinningIcon} size={24} />
        <p>{t('account.loading')}</p>
      </main>
    )

  if (state.status !== 'ready') return (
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
          <div className={styles.modelNote}>
            <span className={styles.modelIcon}>
              <KeyIcon size={18} />
            </span>
            <div>
              <h2>{t('account.modelConnectionTitle')}</h2>
              <p>{t('account.modelConnectionDescription')}</p>
              <span>{t('account.modelBillingNote')}</span>
            </div>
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
