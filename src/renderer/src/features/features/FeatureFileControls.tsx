import { type ReactElement, useRef } from 'react'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import type { DesktopFeatureInstallProgress } from '@velaros/ipc'
import { ExportIcon } from '@phosphor-icons/react/dist/csr/Export'
import { FolderPlusIcon } from '@phosphor-icons/react/dist/csr/FolderPlus'
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/csr/UploadSimple'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'

import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/FeatureSettingsSection.module.css'

/** 原生文件和文件夹选择保持独立；清空文件输入后可再次选择同一归档。 */
export function FeatureImportControls({
  busy,
  onFile,
  onDirectory,
}: {
  busy: boolean
  onFile(file: File): void
  onDirectory(): void
}): ReactElement {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <BubbleTooltip content={t('settings.featureImportFolderHint')}>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          aria-haspopup="dialog"
          onClick={onDirectory}
        >
          <FolderPlusIcon size={16} aria-hidden="true" />
          {t('settings.featureImportFolder')}
        </Button>
      </BubbleTooltip>
      <BubbleTooltip content={t('settings.featureImportFileHint')}>
        <Button
          size="sm"
          disabled={busy}
          aria-haspopup="dialog"
          onClick={() => input.current?.click()}
        >
          <UploadSimpleIcon size={16} aria-hidden="true" />
          {t('settings.featureImport')}
        </Button>
      </BubbleTooltip>
      <input
        ref={input}
        type="file"
        accept=".md,.zip,.skill,.json"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onFile(file)
        }}
      />
    </>
  )
}

const transfers = {
  download: { icon: DownloadSimpleIcon, label: 'settings.featureToolDownload' },
  install: { icon: DownloadSimpleIcon, label: 'settings.featureInstall' },
  pause: { icon: PauseIcon, label: 'settings.featurePauseDownload' },
  resume: { icon: PlayIcon, label: 'settings.featureResumeDownload' },
  update: { icon: ArrowsClockwiseIcon, label: 'settings.featureUpdate' },
  export: { icon: ExportIcon, label: 'settings.featureExport' },
} as const

export function FeatureTransferButton({
  name,
  action,
  updateVersion,
  disabled,
  pending,
  onClick,
}: {
  name: string
  action: keyof typeof transfers
  updateVersion?: string
  disabled: boolean
  pending?: DesktopFeatureInstallProgress['phase']
  onClick(): void
}): ReactElement {
  const { t } = useI18n()
  const { icon: Icon, label: key } = transfers[action]
  const label = pending
    ? t(
        pending === 'downloading'
          ? 'settings.featureDownloading'
          : pending === 'verifying'
            ? 'settings.featureVerifying'
            : 'settings.featureInstalling'
      )
    : t(key, { name })
  const tooltip =
    !pending && updateVersion ? t('settings.featureUpdateReady', { version: updateVersion }) : label
  return (
    <BubbleTooltip content={tooltip}>
      <Button
        className={styles.cardControl}
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        aria-haspopup={action === 'export' ? 'dialog' : undefined}
        aria-busy={!!pending}
        disabled={disabled}
        onClick={onClick}
      >
        {pending ? (
          <SpinnerGapIcon size={16} className={styles.spinner} aria-hidden="true" />
        ) : (
          <Icon size={16} aria-hidden="true" />
        )}
      </Button>
    </BubbleTooltip>
  )
}
