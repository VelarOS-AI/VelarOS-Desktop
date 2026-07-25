import { type FormEvent, type ReactElement, useState } from 'react'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import { isPresent, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import { GoogleBrandIcon } from '@components/brand'
import { useI18n } from '@/i18n'

import { useCloudAccount } from './CloudAccountContext'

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
  const { signIn, signInWithGoogle, openWebsitePage, openAccountPage } = useCloudAccount()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState<Nullable<CloudSignInMethod>>(null)
  const [error, setError] = useState<Nullable<string>>(null)
  const [seatConflictOpen, setSeatConflictOpen] = useState(false)
  const [seatConflictError, setSeatConflictError] = useState<Nullable<string>>(null)

  const setSubmittingMethod = (method: Nullable<CloudSignInMethod>): void => {
    setSubmitting(method)
    onSubmittingChange?.(isPresent(method))
  }

  const handleSignInFailure = (reason: unknown, method: CloudSignInMethod): void => {
    if (reason instanceof AppError && reason.code === 'DESKTOP_OFFLINE_SEAT_OCCUPIED') {
      setSeatConflictError(null)
      setSeatConflictOpen(true)
      return
    }
    setError(method === 'password' ? t('account.signInFailed') : t('account.googleSignInFailed'))
  }

  const performSignIn = async (method: CloudSignInMethod): Promise<void> => {
    setSubmittingMethod(method)
    setError(null)
    try {
      if (method === 'password') await signIn(email.trim(), password)
      else await signInWithGoogle()
      setPassword('')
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
    await performSignIn('password')
  }

  return (
    <>
      <form className={styles.form} onSubmit={(event) => void submit(event)}>
        <Button
          type="button"
          variant="outline"
          className={styles.googleButton}
          disabled={!!submitting}
          onClick={() => void performSignIn('google')}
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
      <Dialog open={seatConflictOpen} onOpenChange={setSeatConflictOpen}>
        <DialogContent className={styles.seatConflictDialog}>
          <DialogHeader>
            <DialogTitle>{t('account.seatConflictTitle')}</DialogTitle>
            <DialogDescription>{t('account.seatConflictDescription')}</DialogDescription>
            {!!seatConflictError && (
              <p className={styles.seatConflictError} role="alert">
                {seatConflictError}
              </p>
            )}
          </DialogHeader>
          <DialogFooter className={styles.seatConflictFooter}>
            <span>{t('account.seatConflictManage')}</span>
            <IconButton
              label={t('account.seatConflictManage')}
              variant="default"
              onClick={() => {
                setSeatConflictError(null)
                void openAccountPage('manageDevices')
                  .then(() => setSeatConflictOpen(false))
                  .catch(() => setSeatConflictError(t('account.seatConflictManageFailed')))
              }}
            >
              <ArrowSquareOutIcon size={18} weight="bold" />
            </IconButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
