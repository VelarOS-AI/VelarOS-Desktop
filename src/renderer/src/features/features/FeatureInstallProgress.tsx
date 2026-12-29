import { type ReactElement } from 'react'
import type { DesktopFeatureInstallProgress } from '@velaros/ipc'

import { useI18n } from '@/i18n/core/I18nContext'
import { formatFileSize } from '@/utils/formatFileSize'
import styles from '@/styles/features/FeatureSettingsSection.module.css'

export function FeatureInstallProgress({
  progress,
  name,
}: {
  progress: DesktopFeatureInstallProgress
  name: string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const { phase, receivedBytes, totalBytes } = progress
  if (phase === 'verifying' || phase === 'installing')
    return (
      <p role="status" className={styles.transfer}>
        {t(phase === 'verifying' ? 'settings.featureVerifying' : 'settings.featureInstalling')}
      </p>
    )
  if (phase !== 'downloading' && phase !== 'paused') return null
  const total = totalBytes !== undefined && totalBytes > 0 ? totalBytes : undefined
  const received = formatFileSize(receivedBytes, 'iec')
  const text = total
    ? t('settings.featureBytesOfTotal', {
        received,
        total: formatFileSize(total, 'iec'),
        percent: Math.min(100, Math.floor((receivedBytes * 100) / total)),
      })
    : t('settings.featureBytesReceived', { received })
  return (
    <div className={styles.transfer} data-paused={phase === 'paused' || undefined}>
      <span>{text}</span>
      <progress
        aria-label={t('settings.featureDownloadProgress', { name })}
        aria-valuetext={text}
        max={total}
        value={total === undefined ? undefined : receivedBytes}
      />
    </div>
  )
}
