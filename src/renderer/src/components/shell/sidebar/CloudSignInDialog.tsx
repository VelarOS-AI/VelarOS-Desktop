import { type ReactElement, useState } from 'react'
import type { CloudWebsitePageTarget } from '@velaros/ipc'

import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n/core/I18nContext'
import { CloudSignInForm } from '@/runtime/account/CloudSignInForm'

import styles from '@/styles/components/shell/CloudSignInDialog.module.css'

export function CloudSignInDialog({
  open,
  onOpenChange,
  signIn,
  signInWithGoogle,
  openWebsitePage,
  onSignedIn,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly openWebsitePage: (target: CloudWebsitePageTarget) => Promise<void>
  readonly onSignedIn?: () => void
}): ReactElement {
  const { t } = useI18n()
  const [submitting, setSubmitting] = useState(false)

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (submitting) return
        onOpenChange(nextOpen)
      }}
      title={t('account.signInTitle')}
      description={t('account.signInDescription')}
      size="md"
      chroming="soft"
      bodyClassName={styles.body}
    >
      <CloudSignInForm
        signIn={signIn}
        signInWithGoogle={signInWithGoogle}
        openWebsitePage={openWebsitePage}
        onSubmittingChange={setSubmitting}
        onSignedIn={() => {
          onSignedIn?.()
          onOpenChange(false)
        }}
      />
    </SettingsPanelDialog>
  )
}
