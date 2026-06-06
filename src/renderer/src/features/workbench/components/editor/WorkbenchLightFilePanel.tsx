import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { type ReactElement, useMemo } from 'react'
import { FileTextIcon } from '@phosphor-icons/react'

import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchLightFilePanelProps {
  tab: WorkbenchLightEditorTab
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

function buildLineNumbers(content: string): string {
  const lineCount = content ? content.split('\n').length : 1
  return Array.from({ length: lineCount }, (_, index) => String(index + 1)).join('\n')
}

export function WorkbenchLightFilePanel({ tab }: WorkbenchLightFilePanelProps): ReactElement {
  const { t } = useI18n()
  const lineNumbers = useMemo(() => buildLineNumbers(tab.content), [tab.content])
  const language = fileLanguage(tab.path) || t('workbench.lightPreviewPlainText')

  return (
    <section className={styles.lightEditorPanel}>
      <header className={styles.lightEditorHeader}>
        <div className={styles.lightEditorTitleGroup}>
          <FileTypeIcon fileName={tab.path} size={15} />
          <Text className={styles.lightEditorTitle} truncate>
            {fileNameFromPath(tab.path)}
          </Text>
          <Text className={styles.lightEditorPath} tone="caption" truncate>
            {tab.sourceLabel ?? tab.path}
          </Text>
        </div>
        <div className={styles.lightEditorMeta}>
          <FileTextIcon size={14} />
          <Text tone="caption" truncate>
            {t('workbench.lightPreviewMeta', {
              language,
              lines: tab.totalLines,
            })}
          </Text>
        </div>
      </header>
      <ScrollArea className={styles.lightEditorScroll} axis="both">
        <div className={styles.lightEditorCodeGrid}>
          <pre className={styles.lightEditorLineNumbers} aria-hidden="true">
            {lineNumbers}
          </pre>
          <pre className={styles.lightEditorCode}>{tab.content || ' '}</pre>
        </div>
        {tab.truncated ? (
          <Text className={styles.lightEditorTruncated} tone="caption">
            {t('workbench.previewTruncated')}
          </Text>
        ) : null}
      </ScrollArea>
    </section>
  )
}
