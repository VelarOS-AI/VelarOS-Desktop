import { type FormEvent, type ReactElement, useState } from 'react'
import { GoogleLogo } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import styles from '@/styles/components/shell/CloudSignInDialog.module.css'

export function CloudSignInDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const { signIn, signInWithGoogle } = useCloudAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState<Nullable<'google' | 'password'>>(null)
  const [error, setError] = useState<Nullable<string>>(null)

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setSubmitting('password')
    setError(null)
    try {
      await signIn(email.trim(), password)
      setPassword('')
      onOpenChange(false)
    } catch (reason) {
      Log.tag('cloud-account').warn('VelarOS account sign in failed', reason)
      setError(t('account.signInFailed'))
    } finally {
      setSubmitting(null)
    }
  }

  const submitGoogle = async (): Promise<void> => {
    setSubmitting('google')
    setError(null)
    try {
      await signInWithGoogle()
      onOpenChange(false)
    } catch (reason) {
      Log.tag('cloud-account').warn('VelarOS Google sign in failed', reason)
      setError(t('account.googleSignInFailed'))
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (submitting === 'password') return
        onOpenChange(nextOpen)
        if (!nextOpen) {
          setPassword('')
          setError(null)
        }
      }}
      title={t('account.signInTitle')}
      description={t('account.signInDescription')}
      size="md"
      chroming="soft"
      bodyClassName={styles.body}
    >
      <form className={styles.form} onSubmit={(event) => void submit(event)}>
        <Button
          type="button"
          variant="outline"
          className={styles.googleButton}
          disabled={!!submitting}
          onClick={() => void submitGoogle()}
        >
          <GoogleLogo size={19} weight="bold" />
          {submitting === 'google'
            ? t('account.googleSignInWaiting')
            : t('account.googleSignInSubmit')}
        </Button>
        <div className={styles.divider}>
          <span>{t('account.signInWithEmail')}</span>
        </div>
        <label>
          <span>{t('account.signInEmail')}</span>
          <Input
            type="email"
            autoComplete="email"
            value={email}
            disabled={!!submitting}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label>
          <span>{t('account.signInPassword')}</span>
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            disabled={!!submitting}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {!!error && <p>{error}</p>}
        <Button type="submit" disabled={!!submitting || !email.trim() || !password}>
          {submitting === 'password' ? t('account.signInSubmitting') : t('account.signInSubmit')}
        </Button>
      </form>
    </SettingsPanelDialog>
  )
}
