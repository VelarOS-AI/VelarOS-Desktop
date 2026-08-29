import { type ReactElement, useState } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import styles from '@styles/components/settings/ProductAnalyticsNoticeDialog.module.css'

export function ProductAnalyticsNoticeDialog(): ReactElement | null {
  const { t } = useStableGlobalMessageTranslate()
  const { config, setConfig } = useAppConfig().advancedRuntime
  const [pending, setPending] = useState(false)
  const open =
    config.productAnalyticsEnabled &&
    config.productAnalyticsNoticeRequired &&
    !config.productAnalyticsNoticeResolved

  if (!open) return null

  const resolve = async (decision: 'allowed' | 'declined'): Promise<void> => {
    if (pending) return
    setPending(true)
    const result = await setConfig({
      productAnalyticsEnabled: decision === 'allowed',
      productAnalyticsNoticeRequired: false,
      productAnalyticsNoticeResolved: true,
      productAnalyticsConsentDecision: decision,
      productAnalyticsConsentReceiptRecorded: false,
    })
    if (!result.ok) setPending(false)
  }

  return (
    <Dialog open>
      <DialogContent
        className={styles.dialog}
        showClose={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('settings.productAnalyticsLabel')}</DialogTitle>
          <DialogDescription>{t('settings.productAnalyticsNoticeDescription')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => void resolve('declined')}
          >
            {t('settings.productAnalyticsNoticeDecline')}
          </Button>
          <Button size="sm" disabled={pending} onClick={() => void resolve('allowed')}>
            {t('settings.productAnalyticsNoticeAllow')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
