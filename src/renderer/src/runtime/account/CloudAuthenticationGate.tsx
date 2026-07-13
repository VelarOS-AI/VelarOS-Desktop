import { type ReactElement, type ReactNode } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'

import { VelarSailMark } from '@components/brand'
import { useI18n } from '@/i18n'
import { StartupIntro } from '@/runtime/StartupIntro'

import { useCloudAccount } from './CloudAccountContext'
import { CloudSignInForm } from './CloudSignInForm'

import styles from '@/styles/components/shell/CloudAuthenticationGate.module.css'

export function CloudAuthenticationGate({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const { t } = useI18n()
  const { state, refresh } = useCloudAccount()

  if (state.status === 'ready') return <>{children}</>
  if (state.status === 'loading')
    return (
      <div className="appStartupRoot">
        <StartupIntro isReady={false} isRevealing={false} />
      </div>
    )

  const unavailable = state.status === 'error'
  return (
    <main className={styles.root} aria-labelledby="cloud-authentication-title">
      <section className={styles.card}>
        <div className={styles.brand}>
          <VelarSailMark size="tiny" motion="steady" showWindLines={false} />
          <span>VelarOS</span>
        </div>
        <div className={styles.heading}>
          <h1 id="cloud-authentication-title">{t('account.signInTitle')}</h1>
          <p>{t(unavailable ? 'account.unavailableDescription' : 'account.signInDescription')}</p>
        </div>
        {unavailable ? (
          <div className={styles.unavailable} role="alert">
            <Button onClick={() => void refresh()}>{t('account.refresh')}</Button>
          </div>
        ) : (
          <CloudSignInForm />
        )}
      </section>
    </main>
  )
}
