import { type FormEvent, type ReactElement, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'

import { GoogleBrandIcon } from '@components/brand'
import { useI18n } from '@/i18n'

import { useCloudAccount } from './CloudAccountContext'
import { type CloudSeatConflictInfo, resolveCloudSeatConflict } from './cloudSignInRejection.pure'

import styles from '@/styles/components/shell/CloudSignInDialog.module.css'

type CloudSignInMethod = 'google' | 'password'

interface CloudSeatConflictState {
  readonly method: CloudSignInMethod
  readonly info: CloudSeatConflictInfo
}

export function CloudSignInForm({
  onSignedIn,
  onSubmittingChange,
}: {
  readonly onSignedIn?: () => void
  readonly onSubmittingChange?: (submitting: boolean) => void
}): ReactElement {
  const { locale, t } = useI18n()
  const { signIn, signInWithGoogle, openWebsitePage } = useCloudAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState<Nullable<CloudSignInMethod>>(null)
  const [error, setError] = useState<Nullable<string>>(null)
  const [seatConflict, setSeatConflict] = useState<Nullable<CloudSeatConflictState>>(null)

  const setSubmittingMethod = (method: Nullable<CloudSignInMethod>): void => {
    setSubmitting(method)
    onSubmittingChange?.(isPresent(method))
  }

  const handleSignInFailure = (reason: unknown, method: CloudSignInMethod): void => {
    const conflict = resolveCloudSeatConflict(AppError.from(reason))
    if (conflict) {
      setSeatConflict({ method, info: conflict })
      setError(null)
      return
    }
    setError(
      method === 'password' ? t('account.signInFailed') : t('account.googleSignInFailed')
    )
  }

  const performSignIn = async (method: CloudSignInMethod, takeover: boolean): Promise<void> => {
    setSubmittingMethod(method)
    setError(null)
    try {
      if (method === 'password') await signIn(email.trim(), password, { takeover })
      else await signInWithGoogle({ takeover })
      setPassword('')
      setSeatConflict(null)
      onSignedIn?.()
    } catch (reason) {
      Log.tag('cloud-account').warn('VelarOS account sign in failed', reason)
      handleSignInFailure(reason, method)
    } finally {
      setSubmittingMethod(null)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    await performSignIn('password', false)
  }

  const describeConflictDevice = (info: CloudSeatConflictInfo): string => {
    const name = info.deviceName ?? t('account.seatConflictUnknownDevice')
    return info.platform ? `${name} · ${info.platform}` : name
  }

  const formatConflictLastSeen = (info: CloudSeatConflictInfo): Nullable<string> => {
    if (!info.lastSeenAt) return null
    const timestamp = Date.parse(info.lastSeenAt)
    if (!Number.isFinite(timestamp)) return null
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(timestamp)
  }

  const conflictLastSeen = seatConflict ? formatConflictLastSeen(seatConflict.info) : null

  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)}>
      <Button
        type="button"
        variant="outline"
        className={styles.googleButton}
        disabled={!!submitting}
        onClick={() => void performSignIn('google', false)}
      >
        <GoogleBrandIcon size={19} />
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
          placeholder={t('account.signInEmailPlaceholder')}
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
          placeholder={t('account.signInPasswordPlaceholder')}
          value={password}
          disabled={!!submitting}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {!!error && <p role="alert">{error}</p>}
      {!!seatConflict && (
        <section className={styles.seatConflict} role="alertdialog" aria-live="polite">
          <strong>{t('account.seatConflictTitle')}</strong>
          <span>
            {t('account.seatConflictDevice', {
              device: describeConflictDevice(seatConflict.info),
            })}
          </span>
          {!!conflictLastSeen && (
            <span>{t('account.seatConflictLastSeen', { time: conflictLastSeen })}</span>
          )}
          <small>{t('account.seatConflictHint')}</small>
          <div className={styles.seatConflictActions}>
            <Button
              type="button"
              disabled={!!submitting}
              onClick={() => void performSignIn(seatConflict.method, true)}
            >
              {submitting === seatConflict.method
                ? t('account.seatConflictTakeoverWaiting')
                : t('account.seatConflictTakeover')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!!submitting}
              onClick={() => setSeatConflict(null)}
            >
              {t('account.seatConflictCancel')}
            </Button>
          </div>
        </section>
      )}
      <Button type="submit" disabled={!!submitting || !email.trim() || !password}>
        {submitting === 'password' ? t('account.signInSubmitting') : t('account.signInSubmit')}
      </Button>
      <div className={styles.registerPrompt}>
        <span>{t('account.registerPrompt')}</span>
        <Button
          type="button"
          variant="link"
          className={styles.registerLink}
          disabled={!!submitting}
          onClick={() => void openWebsitePage('register')}
        >
          {t('account.registerLink')}
        </Button>
      </div>
    </form>
  )
}
