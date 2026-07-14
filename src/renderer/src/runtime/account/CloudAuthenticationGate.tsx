import { type ReactElement, type ReactNode } from 'react'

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
  const { state } = useCloudAccount()

  if (state.status === 'ready' || state.status === 'local-only') return <>{children}</>
  if (state.status === 'loading')
    return (
      <div className="appStartupRoot">
        <StartupIntro isReady={false} isRevealing={false} />
      </div>
    )

  return (
    <main className={styles.root} aria-label={t('account.signInTitle')}>
      <section className={styles.card}>
        <div className={styles.brand}>
          <VelarSailMark size="tiny" motion="steady" showWindLines={false} />
          <span>VelarOS</span>
        </div>
        <div className={styles.heading}>
          <p>{t('account.signInDescription')}</p>
        </div>
        <CloudSignInForm />
      </section>
    </main>
  )
}
