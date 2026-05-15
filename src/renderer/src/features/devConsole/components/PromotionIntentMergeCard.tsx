import { type ReactElement } from 'react'
import { GitBranchIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { Button, Text } from '@velaros/ui-foundation'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'
import type { SelfIterationPromotionIntent } from '@/features/devConsole/selfIteration/selfIterationPromotionIntent'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

export interface PromotionIntentMergeCardProps {
  intent: SelfIterationPromotionIntent
  isRestartingSelf: boolean
  onMerge: () => void | Promise<void>
}

export function PromotionIntentMergeCard({
  intent,
  isRestartingSelf,
  onMerge,
}: PromotionIntentMergeCardProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()

  return (
    <section
      className={StyleUtils.cx(styles.targetRuntimeStreamCard, styles.promotionIntentMergeCard)}
      aria-label={t('devConsole.promotionIntentMergeTitle')}
    >
      <div className={styles.targetRuntimeInfo}>
        <span
          className={StyleUtils.cx(
            styles.targetRuntimeStatusIcon,
            styles.targetRuntimeStatusIconActive
          )}
          aria-hidden="true"
        >
          <GitBranchIcon size={18} weight="fill" />
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>
            {t('devConsole.promotionIntentMergeTitle')}
          </div>
          <div className={styles.targetRuntimeMeta}>
            <Text>{t('devConsole.promotionIntentMergeDescription')}</Text>
            <Text title={intent.reason}>{intent.reason}</Text>
            {intent.requiresHostRestart ? (
              <Text>{t('devConsole.promotionIntentMergeRestartHint')}</Text>
            ) : null}
          </div>
        </div>
      </div>

      <Button
        variant="default"
        size="sm"
        disabled={isRestartingSelf}
        onClick={() => {
          void onMerge()
        }}
      >
        {isRestartingSelf ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GitBranchIcon size={14} />
        )}
        {isRestartingSelf
          ? t('devConsole.promotionIntentMergeWorking')
          : t('devConsole.promotionIntentMergeButton')}
      </Button>
    </section>
  )
}
