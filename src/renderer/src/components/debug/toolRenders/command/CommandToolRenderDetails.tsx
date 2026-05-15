import type { ReactElement } from 'react'

import { Paragraph, Stack } from '@velaros/ui-foundation'

import {
  type AppLocale,
  type ToolCallBlock,
  type WorkspaceBackgroundProcessInfo,
  type WorkspaceCommandResult,
} from '@shared/types'
import { StyleUtils } from '@utils/style/style.utils'
import { formatUnknownPayload, truncateLocalizedCommandOutput } from '@utils/tool/toolDisplay.utils'
import { translateMessage } from '@/i18n/core/i18n.shared'
import type { MessageKey } from '@/i18n/messages'

import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'

const cx = StyleUtils.bindCx(styles)

interface CommandToolRenderDetailsProps {
  block: ToolCallBlock
  cwd: string | null
  result: WorkspaceCommandResult | null
  backgroundProcess: WorkspaceBackgroundProcessInfo | null
  stdout: string
  stderr: string
  locale: AppLocale
}

export function CommandToolRenderDetails({
  block,
  cwd,
  result,
  backgroundProcess,
  stdout,
  stderr,
  locale,
}: CommandToolRenderDetailsProps): ReactElement {
  const t = (key: MessageKey, params?: Parameters<typeof translateMessage>[2]) =>
    translateMessage(locale, key, params)

  return (
    <Stack className={styles.sections} gap="sm">
      <div className={styles.metaGrid}>
        {!!cwd && (
          <div className={styles.metaItem}>
            <Paragraph spacing="none" className={styles.metaLabel}>
              {t('commandTool.metaDirectory')}
            </Paragraph>
            <Paragraph spacing="none" className={styles.metaValue} title={cwd}>
              {cwd}
            </Paragraph>
          </div>
        )}
        {!!result && (
          <div className={styles.metaItem}>
            <Paragraph spacing="none" className={styles.metaLabel}>
              {t('commandTool.metaResult')}
            </Paragraph>
            <Paragraph spacing="none" className={styles.metaValue}>
              {t('commandTool.exitCodeDuration', {
                exitCode: result.exitCode ?? '—',
                duration: result.durationMs,
              })}
            </Paragraph>
          </div>
        )}
        {!!result?.verification && result.verification.kind !== 'unknown' && (
          <div className={styles.metaItem}>
            <Paragraph spacing="none" className={styles.metaLabel}>
              {t('commandTool.metaType')}
            </Paragraph>
            <Paragraph spacing="none" className={styles.metaValue}>
              {result.verification.kind}
            </Paragraph>
          </div>
        )}
      </div>

      {!!backgroundProcess && (
        <Stack className={styles.section} gap="xs">
          <Paragraph spacing="none" className={styles.sectionLabel}>
            {t('commandTool.sectionBackground')}
          </Paragraph>
          <pre className={styles.code}>
            {truncateLocalizedCommandOutput(
              formatUnknownPayload({
                pid: backgroundProcess.pid,
                logPath: backgroundProcess.logPath,
                ports: backgroundProcess.ports,
                reason: backgroundProcess.reason,
                terminateCommand: backgroundProcess.terminateCommand,
                forceTerminateCommand: backgroundProcess.forceTerminateCommand,
                fallbackTerminateCommand: backgroundProcess.fallbackTerminateCommand,
              }),
              locale,
              2400
            )}
          </pre>
        </Stack>
      )}

      {!!stdout && (
        <Stack className={styles.section} gap="xs">
          <Paragraph spacing="none" className={styles.sectionLabel}>
            {t('commandTool.sectionStdout')}
          </Paragraph>
          <pre className={styles.code}>{stdout}</pre>
        </Stack>
      )}

      {!!stderr && (
        <Stack className={styles.section} gap="xs">
          <Paragraph spacing="none" className={cx('sectionLabel', 'errorLabel')}>
            {t('commandTool.sectionStderr')}
          </Paragraph>
          <pre className={cx('code', 'errorCode')}>{stderr}</pre>
        </Stack>
      )}

      {!!block.error && (
        <Stack className={styles.section} gap="xs">
          <Paragraph spacing="none" className={cx('sectionLabel', 'errorLabel')}>
            {t('commandTool.sectionError')}
          </Paragraph>
          <pre className={cx('code', 'errorCode')}>
            {truncateLocalizedCommandOutput(block.error, locale, 2400)}
          </pre>
        </Stack>
      )}
    </Stack>
  )
}
