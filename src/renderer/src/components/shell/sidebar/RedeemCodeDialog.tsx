import { type FormEvent, type ReactElement, useState } from 'react'
import { CheckCircleIcon, GiftIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import styles from '@/styles/components/shell/RedeemCodeDialog.module.css'

export function RedeemCodeDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const { redeemCode, refresh } = useCloudAccount()
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [message, setMessage] = useState<Nullable<string>>(null)
  const [error, setError] = useState<Nullable<string>>(null)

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
      setMessage(
        result.softwareDays > 0
          ? t('account.redeemSuccess', { days: result.softwareDays })
          : t('account.redeemSuccessGeneric')
      )
      await refresh()
    } catch (reason) {
      Log.tag('account-benefits').warn('Failed to redeem account code', reason)
      setError(t('account.redeemFailed'))
    } finally {
      setRedeeming(false)
    }
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (redeeming) return
    onOpenChange(nextOpen)
    if (!nextOpen) {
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
      size="md"
      chroming="soft"
      bodyClassName={styles.body}
      footer={
        <Button size="sm" onClick={() => handleOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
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
            autoComplete="off"
            placeholder={t('account.redeemCodePlaceholder')}
            disabled={redeeming}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
          />
          <Button type="submit" size="sm" disabled={redeeming || !code.trim()}>
            {redeeming ? t('account.redeemSubmitting') : t('account.redeemSubmit')}
          </Button>
        </form>
      </section>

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
