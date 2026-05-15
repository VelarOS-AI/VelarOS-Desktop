import { type ReactElement } from 'react'
import { PlayIcon, SpinnerGapIcon, WarningCircleIcon } from '@phosphor-icons/react'

import { Button, Text } from '@velaros/ui-foundation'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'
import type { SelfIterationHostRestartRequest } from '@/features/devConsole/selfIteration/selfIterationHostRestart'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

export interface HostRestartRequestCardProps {
  request: SelfIterationHostRestartRequest
  isRestartingSelf: boolean
  onApprove: () => void | Promise<void>
}

export function HostRestartRequestCard({
  request,
  isRestartingSelf,
  onApprove,
}: HostRestartRequestCardProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()

  return (
    <section
      className={StyleUtils.cx(styles.targetRuntimeStreamCard, styles.hostRestartRequestCard)}
      aria-label={t('devConsole.hostRestartRequestTitle')}
    >
      <div className={styles.targetRuntimeInfo}>
        <span
          className={StyleUtils.cx(
            styles.targetRuntimeStatusIcon,
            styles.targetRuntimeStatusIconWarning
          )}
          aria-hidden="true"
        >
          <WarningCircleIcon size={18} weight="fill" />
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>{t('devConsole.hostRestartRequestTitle')}</div>
          <div className={styles.targetRuntimeMeta}>
            <Text title={request.reason}>{request.reason}</Text>
            {request.changedFiles.length ? (
              <Text title={request.changedFiles.join('\n')}>
                {t('devConsole.hostRestartChangedFiles', {
                  count: request.changedFiles.length,
                })}
              </Text>
            ) : null}
            <Text>{request.promotion.commitSha ?? '-'}</Text>
          </div>
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        disabled={isRestartingSelf}
        onClick={() => {
          void onApprove()
        }}
      >
        {isRestartingSelf ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <PlayIcon size={14} />
        )}
        {isRestartingSelf ? t('devConsole.restartingSelf') : t('devConsole.restartSelfAndResume')}
      </Button>
    </section>
  )
}
