import { type ReactElement } from 'react'
import { ArrowsClockwiseIcon, CheckCircleIcon, XCircleIcon, XIcon } from '@phosphor-icons/react'

import type { DevWorkbenchEventRecord, DevWorkbenchRunRecord } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface RunVerificationSidePaneProps {
  activeRun: Nullable<DevWorkbenchRunRecord>
  events: DevWorkbenchEventRecord[]
  latestVerificationLabel: Nullable<string>
  latestVerificationFailed: boolean
  onRequestClose: () => void
}

/** 开发工作台运行/验证账本侧栏。 */
export function RunVerificationSidePane({
  activeRun,
  events,
  latestVerificationLabel,
  latestVerificationFailed,
  onRequestClose,
}: RunVerificationSidePaneProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const verificationEvents = events.filter((event) => event.kind === 'verification').slice(0, 8)

  return (
    <aside className={cx('runVerificationSidePane')} aria-label={t('devWorkbench.runLedgerTitle')}>
      <Inline className={cx('runVerificationHeader')} align="center" justify="between">
        <Text tone="strong">{t('devWorkbench.runLedgerTitle')}</Text>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('devWorkbench.closeRunLedger')}
          onClick={onRequestClose}
        >
          <XIcon size={14} />
        </IconButton>
      </Inline>
      <Paragraph spacing="sm" tone="muted">
        {t('devWorkbench.runLedgerDescription')}
      </Paragraph>
      {activeRun ? (
        <div className={cx('runVerificationCard')}>
          <Text tone="strong">{activeRun.objective}</Text>
          <Paragraph spacing="none" tone="muted">
            {activeRun.status} / {activeRun.phase}
          </Paragraph>
          {activeRun.currentStep ? (
            <Paragraph spacing="none">{activeRun.currentStep}</Paragraph>
          ) : null}
        </div>
      ) : (
        <Paragraph spacing="sm" tone="muted">
          {t('devWorkbench.runLedgerEmpty')}
        </Paragraph>
      )}
      {latestVerificationLabel ? (
        <Inline gap="xs" align="center" className={cx('runVerificationLatest')}>
          {latestVerificationFailed ? (
            <XCircleIcon size={14} className={cx('runVerificationFailedIcon')} />
          ) : (
            <CheckCircleIcon size={14} className={cx('runVerificationPassedIcon')} />
          )}
          <Text>{latestVerificationLabel}</Text>
        </Inline>
      ) : null}
      <Text tone="strong" className={cx('runVerificationSectionTitle')}>
        {t('devWorkbench.verificationEventsTitle')}
      </Text>
      {verificationEvents.isEmpty ? (
        <Paragraph spacing="sm" tone="muted">
          {t('devWorkbench.verificationEventsEmpty')}
        </Paragraph>
      ) : (
        <ul className={cx('runVerificationEventList')}>
          {verificationEvents.map((event) => (
            <li key={event.id} className={cx('runVerificationEventItem')}>
              <Text tone="strong">{event.title}</Text>
              {event.summary ? (
                <Paragraph spacing="none" tone="muted">
                  {event.summary}
                </Paragraph>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Paragraph spacing="sm" tone="muted" className={cx('runVerificationCliHint')}>
        {t('devWorkbench.cliQualityHint')}
      </Paragraph>
      <Inline gap="xs" align="center">
        <ArrowsClockwiseIcon size={14} aria-hidden />
        <Text tone="secondary">{t('devWorkbench.cliQualityCommands')}</Text>
      </Inline>
    </aside>
  )
}
