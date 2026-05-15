import {
  type ChangeEvent,
  type DragEvent,
  memo,
  type ReactElement,
  useCallback,
  useId,
  useRef,
  useState,
} from 'react'
import { DownloadSimpleIcon, UploadSimpleIcon } from '@phosphor-icons/react'

import { Button, Text } from '@velaros/ui-foundation'
import { SettingsCard } from '@velaros/ui-velar'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/model/TeamModelConfigImportCard.module.css'

const TEAM_MODEL_CONFIG_ACCEPT = '.json,application/json'

export interface TeamModelConfigImportCardCopy {
  title: string
  hint: string
  downloadTemplateLabel: string
  uploadLabel: string
  fileHint: string
}

export interface TeamModelConfigImportFeedback {
  tone: 'success' | 'error'
  message: string
}

export interface TeamModelConfigImportCardProps {
  className?: string
  copy: TeamModelConfigImportCardCopy
  feedback: TeamModelConfigImportFeedback | null
  onDownloadTemplate: () => void
  onImportFile: (file: File) => void
}

function TeamModelConfigImportCardImpl({
  className,
  copy,
  feedback,
  onDownloadTemplate,
  onImportFile,
}: TeamModelConfigImportCardProps): ReactElement {
  const inputId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragActive, setDragActive] = useState(false)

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

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>): void => {
      event.preventDefault()
      setDragActive(false)
      importFile(event.dataTransfer.files?.[0])
    },
    [importFile]
  )

  return (
    <SettingsCard
      data-business-team-model-config-import-card
      className={StyleUtils.cx(styles.root, className)}
    >
      <div className={styles.header}>
        <div className={styles.copy}>
          <p className={styles.title}>{copy.title}</p>
          <p className={styles.hint}>{copy.hint}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onDownloadTemplate}>
          <DownloadSimpleIcon size={16} />
          {copy.downloadTemplateLabel}
        </Button>
      </div>

      <div
        className={StyleUtils.cx(styles.dropZone, dragActive && styles.dropZoneActive)}
        onDragEnter={(event) => {
          event.preventDefault()
          setDragActive(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
        }}
        onDragLeave={(event) => {
          event.preventDefault()
          if (event.currentTarget === event.target) {
            setDragActive(false)
          }
        }}
        onDrop={handleDrop}
      >
        <input
          id={inputId}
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
        <Text tone="secondary" className={styles.fileHint}>
          {copy.fileHint}
        </Text>
      </div>

      {feedback && (
        <p
          className={StyleUtils.cx(
            styles.feedback,
            feedback.tone === 'success' ? styles.feedbackSuccess : styles.feedbackError
          )}
        >
          {feedback.message}
        </p>
      )}
    </SettingsCard>
  )
}

export const TeamModelConfigImportCard = memo(TeamModelConfigImportCardImpl)
TeamModelConfigImportCard.displayName = 'TeamModelConfigImportCard'
