import type { ReactElement } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { FileTypeIcon, Text } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface StatusBarProps {
  projectName: string
  selectedFilePath: string | null
  cursorPosition: {
    line: number
    column: number
  }
  hasUnsavedChanges: boolean
  isSavingFile: boolean
  openFileCount: number
  commandStatusLabel: string
}

export function StatusBar({
  projectName,
  selectedFilePath,
  cursorPosition,
  hasUnsavedChanges,
  isSavingFile,
  openFileCount,
  commandStatusLabel,
}: StatusBarProps): ReactElement {
  const { t } = useI18n()
  const pathSegments = selectedFilePath?.split('/').filter(Boolean) ?? []
  const fileName = pathSegments.at(-1) ?? ''

  return (
    <footer className={styles.statusBar}>
      {selectedFilePath ? (
        <div className={styles.statusPathTrail} title={`${projectName}/${selectedFilePath}`}>
          <Text truncate tone="caption" className={styles.statusPathSegment}>
            {projectName}
          </Text>
          {pathSegments.map((segment, index) => {
            const isFile = index === pathSegments.length - 1

            return (
              <span key={`${index}:${segment}`} className={styles.statusPathPart}>
                <CaretRightIcon size={11} className={styles.statusPathSeparator} />
                <Text
                  truncate
                  tone="caption"
                  className={isFile ? styles.statusPathFile : styles.statusPathSegment}
                >
                  {isFile ? <FileTypeIcon fileName={fileName} size={13} /> : null}
                  <span>{segment}</span>
                </Text>
              </span>
            )
          })}
        </div>
      ) : (
        <Text truncate tone="caption" className={styles.statusBarItem}>
          {t('workbench.noFileSelected')}
        </Text>
      )}
      <Text truncate tone="caption" className={styles.statusBarItem}>
        {t('workbench.cursorPosition', cursorPosition)}
      </Text>
      {selectedFilePath ? (
        <Text truncate tone="caption" className={styles.statusBarItem}>
          {isSavingFile
            ? t('workbench.saving')
            : hasUnsavedChanges
              ? t('workbench.unsaved')
              : t('workbench.saved')}
        </Text>
      ) : null}
      <span className={styles.statusBarSpacer} />
      <Text truncate tone="caption" className={styles.statusBarItem}>
        {t('workbench.openFileCount', { count: openFileCount })}
      </Text>
      <Text truncate tone="caption" className={styles.statusBarItem}>
        {commandStatusLabel}
      </Text>
    </footer>
  )
}
