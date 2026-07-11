import { type FormEvent, type ReactElement, useEffect, useState } from 'react'
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CopyIcon,
  GiftIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import {
  type AccountBenefitsSnapshot,
  openVelarOSAccountUrl,
} from '@/runtime/account/cloudAccountModel'

import styles from '@/styles/components/shell/RedeemInviteDialog.module.css'

export function RedeemInviteDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const { getBenefits, redeemCode, refresh } = useCloudAccount()
  const [benefits, setBenefits] = useState<Nullable<AccountBenefitsSnapshot>>(null)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [redeeming, setRedeeming] = useState(false)
  const [message, setMessage] = useState<Nullable<string>>(null)
  const [error, setError] = useState<Nullable<string>>(null)

  useEffect(() => {
    if (!open) return
    let canceled = false
    setLoading(true)
    setError(null)
    void getBenefits()
      .then((snapshot) => {
        if (!canceled) setBenefits(snapshot)
      })
      .catch((reason) => {
        Log.tag('account-benefits').warn('Failed to load account benefits', reason)
        if (!canceled) setError(t('account.redeemFailed'))
      })
      .finally(() => {
        if (!canceled) setLoading(false)
      })
    return () => {
      canceled = true
    }
  }, [getBenefits, open, t])

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const normalized = code.trim()
    if (!normalized) return
    setRedeeming(true)
    setMessage(null)
    setError(null)
    try {
      const result = await redeemCode(normalized)
      setCode('')
      setMessage(t('account.redeemSuccess', { days: result.softwareDays }))
      await refresh()
    } catch (reason) {
      Log.tag('account-benefits').warn('Failed to redeem account code', reason)
      setError(t('account.redeemFailed'))
    } finally {
      setRedeeming(false)
    }
  }

  const copyInvite = async (): Promise<void> => {
    if (!benefits) return
    await navigator.clipboard.writeText(benefits.referral.inviteUrl)
    setMessage(t('account.inviteCopied'))
    setError(null)
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (redeeming) return
    onOpenChange(nextOpen)
    if (!nextOpen) {
      setBenefits(null)
      setCode('')
      setMessage(null)
      setError(null)
    }
  }

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('account.redeemTitle')}
      description={t('account.redeemDescription')}
      size="lg"
      chroming="soft"
      bodyClassName={styles.body}
      footer={
        <Button size="sm" onClick={() => handleOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <div className={styles.grid}>
        <section className={styles.card}>
          <span className={styles.icon}>
            <GiftIcon size={19} />
          </span>
          <div>
            <span className={styles.eyebrow}>{t('account.redeemCodeLabel')}</span>
            <h3>{t('account.redeemTitle')}</h3>
            <p>{t('account.redeemDescription')}</p>
          </div>
          <form className={styles.redeemForm} onSubmit={(event) => void submit(event)}>
            <Input
              value={code}
              autoCapitalize="characters"
              placeholder={t('account.redeemCodePlaceholder')}
              disabled={redeeming}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
            <Button type="submit" size="sm" disabled={redeeming || !code.trim()}>
              {redeeming ? t('account.redeemSubmitting') : t('account.redeemSubmit')}
            </Button>
          </form>
        </section>

        <section className={styles.card}>
          <span className={styles.icon}>
            <UsersThreeIcon size={19} />
          </span>
          {loading ? (
            <p className={styles.loading}>{t('account.inviteLoading')}</p>
          ) : benefits ? (
            <>
              <div>
                <span className={styles.eyebrow}>{t('account.inviteTitle')}</span>
                <h3>{t('account.inviteTitle')}</h3>
                <p>
                  {t('account.inviteDescription', {
                    registerDays: benefits.referral.registrationRewardDays,
                    purchaseDays: benefits.referral.purchaseRewardDays,
                  })}
                </p>
              </div>
              <div className={styles.progress}>
                <strong>
                  {t('account.inviteProgress', {
                    count: benefits.referral.registeredCount,
                    max: benefits.referral.maxRewardedInvites,
                    days: benefits.referral.rewardedDays,
                  })}
                </strong>
                <span>{benefits.referral.code}</span>
              </div>
              <div className={styles.actions}>
                <Button variant="outline" size="sm" onClick={() => void copyInvite()}>
                  <CopyIcon size={15} />
                  {t('account.inviteCopy')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openVelarOSAccountUrl(benefits.referral.inviteUrl)}
                >
                  <ArrowSquareOutIcon size={15} />
                  {t('account.inviteOpen')}
                </Button>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {!!message && (
        <p className={styles.success}>
          <CheckCircleIcon size={17} />
          {message}
        </p>
      )}
      {!!error && <p className={styles.error}>{error}</p>}
    </SettingsPanelDialog>
  )
}
