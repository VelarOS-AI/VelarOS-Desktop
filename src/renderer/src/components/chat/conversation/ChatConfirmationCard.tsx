import type { ReactElement } from 'react'
import { ShieldCheckIcon } from '@phosphor-icons/react'
import { Button, Inline } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/ChatConfirmationCard.module.css'

interface ChatConfirmationCardProps {
  message: string | null
  onApprove: () => void
  onReject: () => void
}

export function ChatConfirmationCard({
  message,
  onApprove,
  onReject,
}: ChatConfirmationCardProps): ReactElement {
  const { t } = useI18n()
  const detail = message?.trim() || t('status.awaitingConfirmationDescription')

  return (
    <div className={styles.root} role="group" aria-label={t('status.awaitingConfirmation')}>
      <div className={styles.icon}>
        <ShieldCheckIcon size={18} weight="fill" />
      </div>
      <div className={styles.body}>
        <div className={styles.title}>{t('status.awaitingConfirmation')}</div>
        <div className={styles.description}>{detail}</div>
        <Inline className={styles.actions} gap="sm" justify="end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={styles.reject}
            onClick={onReject}
          >
            {t('common.reject')}
          </Button>
          <Button type="button" size="sm" className={styles.approve} onClick={onApprove}>
            {t('common.approve')}
          </Button>
        </Inline>
      </div>
    </div>
  )
}
