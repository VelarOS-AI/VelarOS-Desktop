import { type ReactElement } from 'react'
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
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly openWebsitePage: (target: CloudWebsitePageTarget) => Promise<void>
}): ReactElement {
  const { t } = useI18n()

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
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
        onSignedIn={() => {
          onOpenChange(false)
        }}
      />
    </SettingsPanelDialog>
  )
}
