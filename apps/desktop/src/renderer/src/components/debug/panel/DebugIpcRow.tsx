import { useMemo, useState } from 'react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import type { ReactElement, ReactNode } from 'react'

import { isToolRelatedIpcChannel } from '@hooks/debug/debugIpcChannels.utils'
import type { DebugIpcTapEvent } from '@hooks/debug/debugIpcTap'
import { formatTraceTimestamp } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugIpcRowProps {
  entry: DebugIpcTapEvent
  locale: AppLocale
}

function IpcDetailSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}): ReactElement {
  return (
    <div className={styles.networkDetailSection}>
      <div className={styles.networkDetailTitle}>{title}</div>
      {children}
    </div>
  )
}

function statusTone(ok: boolean): string {
  return ok ? styles.networkStatusOk : styles.networkStatusFailed
}

export function DebugIpcRow({ entry, locale }: DebugIpcRowProps): ReactElement {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const isToolChannel = isToolRelatedIpcChannel(entry.channel)

  const statusLabel = entry.ok ? 'ok' : t('debug.sections.failed')
  const channelLabel = useMemo(() => {
    if (!isToolChannel) return entry.channel
    return `${entry.channel}`
  }, [entry.channel, isToolChannel])

  const hasExpandableDetail = !!entry.argsPreview || !!entry.resultPreview || !!entry.error

  return (
    <div className={styles.networkRow}>
      <button
        type="button"
        className={styles.networkRowButton}
        aria-expanded={expanded}
        onClick={() => setExpanded((previous) => !previous)}
      >
        <span className={`${styles.networkStatus} ${statusTone(entry.ok)}`}>{statusLabel}</span>
        <span className={styles.networkMethod}>{isToolChannel ? 'IPC↑' : 'IPC'}</span>
        <span className={styles.networkUrl} title={entry.channel}>
          {channelLabel}
        </span>
        <span className={styles.networkMeta}>
          {entry.durationMs}ms · {formatTraceTimestamp(entry.startedAt, locale)}
        </span>
      </button>

      {expanded && (
        <div className={styles.networkDetail}>
          <IpcDetailSection title={t('debug.ipc.general')}>
            <dl className={styles.networkKvList}>
              <div className={styles.networkKvRow}>
                <dt className={styles.networkKvKey}>{t('debug.ipc.channel')}</dt>
                <dd className={styles.networkKvValue}>{entry.channel}</dd>
              </div>
              <div className={styles.networkKvRow}>
                <dt className={styles.networkKvKey}>{t('debug.ipc.direction')}</dt>
                <dd className={styles.networkKvValue}>{t('debug.ipc.directionRendererToMain')}</dd>
              </div>
              <div className={styles.networkKvRow}>
                <dt className={styles.networkKvKey}>{t('debug.network.duration')}</dt>
                <dd className={styles.networkKvValue}>{`${entry.durationMs}ms`}</dd>
              </div>
              <div className={styles.networkKvRow}>
                <dt className={styles.networkKvKey}>{t('debug.network.startedAt')}</dt>
                <dd className={styles.networkKvValue}>
                  {formatTraceTimestamp(entry.startedAt, locale)}
                </dd>
              </div>
              {!!entry.error && (
                <div className={styles.networkKvRow}>
                  <dt className={styles.networkKvKey}>{t('debug.network.error')}</dt>
                  <dd className={styles.networkKvValue}>{entry.error}</dd>
                </div>
              )}
            </dl>
          </IpcDetailSection>

          {!!entry.argsPreview && (
            <IpcDetailSection title={t('debug.ipc.args')}>
              <pre className={styles.networkBodyPreview}>
                {entry.argsPreview}
                {entry.argsTruncated ? `\n${t('debug.network.truncated')}` : ''}
              </pre>
            </IpcDetailSection>
          )}

          {entry.resultPreview ? (
            <IpcDetailSection title={t('debug.ipc.result')}>
              <pre className={styles.networkBodyPreview}>
                {entry.resultPreview}
                {entry.resultTruncated ? `\n${t('debug.network.truncated')}` : ''}
              </pre>
            </IpcDetailSection>
          ) : (
            !!(hasExpandableDetail && entry.ok && !entry.resultPreview) && (
              <IpcDetailSection title={t('debug.ipc.result')}>
                <div className={styles.networkDetailEmpty}>—</div>
              </IpcDetailSection>
            )
          )}
        </div>
      )}
    </div>
  )
}
