import { type ReactElement, useRef } from 'react'
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple'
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

export function FeatureExportButton({
  name,
  disabled,
  onExport,
}: {
  name: string
  disabled: boolean
  onExport(): void
}): ReactElement {
  const { t } = useI18n()
  const label = t('settings.featureExport', { name })
  return (
    <BubbleTooltip content={label}>
      <Button
        className={styles.cardControl}
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={onExport}
      >
        <DownloadSimpleIcon size={16} aria-hidden="true" />
      </Button>
    </BubbleTooltip>
  )
}
