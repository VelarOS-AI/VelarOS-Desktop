import type { ReactElement } from 'react'
import type {
  AppLocale,
  ToolCallBlock,
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
} from '@shared/types'
import { Stack } from '@/components/ui'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/debug/toolRenders/command/CommandToolRender.module.css'
import { formatPayload, truncateDisplay } from './commandToolRender.shared'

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
  const t = (key: Parameters<typeof readMessage>[1], params?: Record<string, string | number>) =>
    interpolate(readMessage(locale, key), params)

  return (
    <Stack className={styles.sections} gap="sm">
      <div className={styles.metaGrid}>
        {!!cwd && (
          <div className={styles.metaItem}>
            <p className={styles.metaLabel}>{t('commandTool.metaDirectory')}</p>
            <p className={styles.metaValue} title={cwd}>
              {cwd}
            </p>
          </div>
        )}
        {!!result && (
          <div className={styles.metaItem}>
            <p className={styles.metaLabel}>{t('commandTool.metaResult')}</p>
            <p className={styles.metaValue}>
              {t('commandTool.exitCodeDuration', {
                exitCode: result.exitCode ?? '—',
                duration: result.durationMs,
              })}
            </p>
          </div>
        )}
        {!!result?.verification && result.verification.kind !== 'unknown' && (
          <div className={styles.metaItem}>
            <p className={styles.metaLabel}>{t('commandTool.metaType')}</p>
            <p className={styles.metaValue}>{result.verification.kind}</p>
          </div>
        )}
      </div>

      {!!backgroundProcess && (
        <Stack className={styles.section} gap="xs">
          <p className={styles.sectionLabel}>{t('commandTool.sectionBackground')}</p>
          <pre className={styles.code}>
            {truncateDisplay(
              formatPayload({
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
          <p className={styles.sectionLabel}>{t('commandTool.sectionStdout')}</p>
          <pre className={styles.code}>{stdout}</pre>
        </Stack>
      )}

      {!!stderr && (
        <Stack className={styles.section} gap="xs">
          <p className={cx('sectionLabel', 'errorLabel')}>{t('commandTool.sectionStderr')}</p>
          <pre className={cx('code', 'errorCode')}>{stderr}</pre>
        </Stack>
      )}

      {!!block.error && (
        <Stack className={styles.section} gap="xs">
          <p className={cx('sectionLabel', 'errorLabel')}>{t('commandTool.sectionError')}</p>
          <pre className={cx('code', 'errorCode')}>
            {truncateDisplay(block.error, locale, 2400)}
          </pre>
        </Stack>
      )}
    </Stack>
  )
}
