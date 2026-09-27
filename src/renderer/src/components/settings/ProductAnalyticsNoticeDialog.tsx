import { type ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import { useProductAnalyticsNotice } from '@/hooks/settings/useProductAnalyticsNotice'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

import styles from '@/styles/components/settings/ProductAnalyticsNoticeDialog.module.css'

export function ProductAnalyticsNoticeDialog(): Nullable<ReactElement> {
  const { t } = useStableGlobalMessageTranslate()
  const { open, pending, resolve } = useProductAnalyticsNotice()

  if (!open) return null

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
