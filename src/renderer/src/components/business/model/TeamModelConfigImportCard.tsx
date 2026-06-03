import {
  type ChangeEvent,
  memo,
  type MouseEvent,
  type ReactElement,
  useCallback,
  useRef,
} from 'react'
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  DownloadSimpleIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import { Button } from '@velaros/ui-foundation'

import styles from '@/styles/components/business/model/TeamModelConfigImportCard.module.css'

const cx = StyleUtils.bindCx(styles)

const TEAM_MODEL_CONFIG_ACCEPT = '.json,application/json'

export interface TeamModelConfigImportCardCopy {
  title: string
  hint: string
  useBuiltinLabel: string
  downloadTemplateLabel: string
  uploadLabel: string
}

export interface TeamModelConfigImportFeedback {
  tone: 'success' | 'error'
  message: string
}

export interface TeamModelConfigImportCardProps {
  className?: string
  copy: TeamModelConfigImportCardCopy
  previewJsonText: string
  feedback: Nullable<TeamModelConfigImportFeedback>
  onUseBuiltin: () => void
  onDownloadTemplate: () => void
  onImportFile: (file: File) => void
}

function TeamModelConfigImportCardImpl({
  className,
  copy,
  previewJsonText,
  feedback,
  onUseBuiltin,
  onDownloadTemplate,
  onImportFile,
}: TeamModelConfigImportCardProps): ReactElement {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const importFile = useCallback(
    (file: File | undefined): void => {
      if (!file) {
        return
      }

      onImportFile(file)
    },
    [onImportFile]
  )

  const handleInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      importFile(event.target.files?.[0])
      event.target.value = ''
    },
    [importFile]
  )

  const stopSummaryToggle = useCallback((event: MouseEvent<HTMLSpanElement>): void => {
    event.preventDefault()
    event.stopPropagation()
  }, [])

  return (
    <details
      data-business-team-model-config-import-card
      className={StyleUtils.cn(
        'velar-settings-card',
        cx("root"),
        "velar-settings-card-overflow-visible",
        className
      )}
    >
      <summary className={styles.header}>
        <span className={styles.copy}>
          <span className={styles.titleRow}>
            <CaretDownIcon aria-hidden size={14} weight="bold" className={styles.caret} />
            <span className={styles.title}>{copy.title}</span>
          </span>
          <span className={styles.hint}>{copy.hint}</span>
        </span>
        <span className={styles.headerActions} onClick={stopSummaryToggle}>
          <Button variant="outline" size="sm" onClick={onUseBuiltin}>
            <ArrowsClockwiseIcon size={16} />
            {copy.useBuiltinLabel}
          </Button>
          <Button variant="outline" size="sm" onClick={onDownloadTemplate}>
            <DownloadSimpleIcon size={16} />
            {copy.downloadTemplateLabel}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept={TEAM_MODEL_CONFIG_ACCEPT}
            className={styles.hiddenInput}
            aria-label={copy.uploadLabel}
            onChange={handleInputChange}
          />
          <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <UploadSimpleIcon size={16} />
            {copy.uploadLabel}
          </Button>
        </span>
      </summary>

      <div className={styles.body}>
        {feedback && (
          <p
            className={cx("feedback", feedback.tone === 'success' ? "feedbackSuccess" : "feedbackError")}
          >
            {feedback.message}
          </p>
        )}
        <pre className={styles.jsonPreview}>{previewJsonText}</pre>
      </div>
    </details>
  )
}

export const TeamModelConfigImportCard = memo(TeamModelConfigImportCardImpl)
TeamModelConfigImportCard.displayName = 'TeamModelConfigImportCard'
