import { type ReactElement, type ReactNode, useEffect } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { VelarSailMark } from '@components/brand'
import { GlobalMessageProvider, useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { StartupIntro } from '@/runtime/StartupIntro'

import { useCloudAccount } from './CloudAccountContext'
import { resolveCloudAuthenticationGateMode } from './cloudAuthenticationGate.pure'
import { CloudSignInForm } from './CloudSignInForm'

import styles from '@/styles/components/shell/CloudAuthenticationGate.module.css'

function SessionInvalidationNotice({ reason }: { readonly reason?: string }): null {
  const { t } = useI18n()
  const message = useGlobalMessage()

  useEffect(() => {
    if (!reason) return
    message.warning({
      title: t(
        reason === 'device-revoked' ? 'account.deviceRevokedTitle' : 'account.sessionReplacedTitle'
      ),
      description: t(
        reason === 'device-revoked'
          ? 'account.deviceRevokedDescription'
          : 'account.sessionReplacedDescription'
      ),
      duration: 12_000,
    })
  }, [message, reason, t])

  return null
}

export function CloudAuthenticationGate({
  children,
}: {
  readonly children: ReactNode
}): ReactElement {
  const { t } = useI18n()
  const { state, refresh } = useCloudAccount()
  const mode = resolveCloudAuthenticationGateMode(state.status)

  switch (mode) {
    case 'content':
      return <>{children}</>
    case 'loading':
      return (
        <div className="appStartupRoot">
          <StartupIntro isReady={false} isRevealing={false} />
        </div>
      )
    default:
      break
  }

  return (
    <GlobalMessageProvider>
      <SessionInvalidationNotice
        reason={state.status === 'signed-out' ? state.reason : undefined}
      />
      <main className={styles.root} aria-label={t('account.signInTitle')}>
        <section className={styles.card}>
          <div className={styles.brand}>
            <VelarSailMark size="tiny" motion="steady" showWindLines={false} />
            <span>VelarOS</span>
          </div>
          <div className={styles.heading}>
            <p>
              {t(
                mode === 'unavailable'
                  ? 'account.unavailableDescription'
                  : 'account.signInDescription'
              )}
            </p>
          </div>
          {mode === 'unavailable' ? (
            <div className={styles.unavailable} role="alert">
              <Button onClick={() => void refresh()}>{t('account.refresh')}</Button>
            </div>
          ) : (
            <CloudSignInForm />
          )}
        </section>
      </main>
    </GlobalMessageProvider>
  )
}
