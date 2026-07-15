import { type FormEvent, type ReactElement, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'

import { GoogleBrandIcon } from '@components/brand'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

import { useCloudAccount } from './CloudAccountContext'
import { resolveCloudSignInRejectionPresentation } from './cloudSignInRejection.pure'

import styles from '@/styles/components/shell/CloudSignInDialog.module.css'

type CloudSignInMethod = 'google' | 'password'

export function CloudSignInForm({
  onSignedIn,
  onSubmittingChange,
}: {
  readonly onSignedIn?: () => void
  readonly onSubmittingChange?: (submitting: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()
  const { signIn, signInWithGoogle, openWebsitePage } = useCloudAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState<Nullable<CloudSignInMethod>>(null)
  const [error, setError] = useState<Nullable<string>>(null)

  const setSubmittingMethod = (method: Nullable<CloudSignInMethod>): void => {
    setSubmitting(method)
    onSubmittingChange?.(isPresent(method))
  }

  const showLoginRejection = (reason: unknown): boolean => {
    const error = AppError.from(reason)
    const presentation = resolveCloudSignInRejectionPresentation(error.code)
    if (!presentation) return false
    globalMessage.error({
      title: t('account.offlineSeatOccupiedTitle'),
      description: t('account.offlineSeatOccupiedDescription'),
      ...presentation,
    })
    return true
  }

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    setSubmittingMethod('password')
    setError(null)
    try {
      await signIn(email.trim(), password)
      setPassword('')
      onSignedIn?.()
    } catch (reason) {
      Log.tag('cloud-account').warn('VelarOS account sign in failed', reason)
      setError(showLoginRejection(reason) ? null : t('account.signInFailed'))
    } finally {
      setSubmittingMethod(null)
    }
  }

  const submitGoogle = async (): Promise<void> => {
    setSubmittingMethod('google')
    setError(null)
    try {
      await signInWithGoogle()
      onSignedIn?.()
    } catch (reason) {
      Log.tag('cloud-account').warn('VelarOS Google sign in failed', reason)
      setError(showLoginRejection(reason) ? null : t('account.googleSignInFailed'))
    } finally {
      setSubmittingMethod(null)
    }
  }

  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)}>
      <Button
        type="button"
        variant="outline"
        className={styles.googleButton}
        disabled={!!submitting}
        onClick={() => void submitGoogle()}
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
