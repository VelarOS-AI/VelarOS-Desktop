import { useMemo, type ReactElement } from 'react'
import { ListBulletsIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { WorkbenchReadFileResult } from '@shared/types'
import { ScrollArea } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import {
  buildWorkbenchEditorOutline,
  type WorkbenchEditorOutlineKind,
} from '@/features/workbench/models/editor/workbenchEditorModel'
import {
  buildWorkbenchProblemLocations,
  type WorkbenchProblemLocationKind,
} from '@/features/workbench/models/editor/workbenchCodeInsightModel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import type { WorkbenchRunCommandResult } from '@shared/types'

export type WorkbenchCodeInsightMode = 'outline' | 'problems'

interface WorkbenchCodeInsightPanelProps {
  mode: WorkbenchCodeInsightMode
  selectedFile: WorkbenchReadFileResult | null
  editorContent: string
  openTabs: WorkbenchOpenEditorTab[]
  selectedFilePath: string | null
  commandResult: WorkbenchRunCommandResult | null
  onGoToLocation: (path: string, line: number, column?: number) => void
}

export interface WorkbenchEditorNavigationRequest {
  id: number
  line: number
  column?: number
}

export function WorkbenchCodeInsightPanel({
  mode,
  selectedFile,
  editorContent,
  openTabs,
  selectedFilePath,
  commandResult,
  onGoToLocation,
}: WorkbenchCodeInsightPanelProps): ReactElement {
  const { t } = useI18n()
  const outlineItems = useMemo(
    () => (selectedFile ? buildWorkbenchEditorOutline(editorContent, selectedFile.path) : []),
    [editorContent, selectedFile]
  )
  const problemLocations = useMemo(
    () => buildWorkbenchProblemLocations({ commandResult, openTabs, selectedFilePath }),
    [commandResult, openTabs, selectedFilePath]
  )
  const isOutline = mode === 'outline'
  const title = isOutline ? t('workbench.editorOutline') : t('workbench.editorProblems')
  const count = isOutline ? outlineItems.length : problemLocations.length

  function outlineKindLabel(kind: WorkbenchEditorOutlineKind): string {
    if (kind === 'class') {
      return t('workbench.outlineKindClass')
    }

    if (kind === 'constant') {
      return t('workbench.outlineKindConstant')
    }

    if (kind === 'enum') {
      return t('workbench.outlineKindEnum')
    }

    if (kind === 'function') {
      return t('workbench.outlineKindFunction')
    }

    if (kind === 'heading') {
      return t('workbench.outlineKindHeading')
    }

    if (kind === 'interface') {
      return t('workbench.outlineKindInterface')
    }

    if (kind === 'method') {
      return t('workbench.outlineKindMethod')
    }

    return t('workbench.outlineKindType')
  }

  function problemKindLabel(kind: WorkbenchProblemLocationKind): string {
    if (kind === 'console') {
      return t('workbench.problemConsole')
    }

    if (kind === 'debugger') {
      return t('workbench.problemDebugger')
    }

    if (kind === 'todo') {
      return t('workbench.problemTodo')
    }

    if (kind === 'command') {
      return t('workbench.problemCommand')
    }

    return t('workbench.problemTrailingWhitespace')
  }

  return (
    <section className={styles.toolWindowPanel}>
      <div className={styles.toolWindowHeader}>
        <div className={styles.toolWindowTitleGroup}>
          {isOutline ? <ListBulletsIcon size={15} /> : <WarningCircleIcon size={15} />}
          <p className={styles.toolWindowTitle}>{title}</p>
          {isOutline && !selectedFile ? null : (
            <span className={styles.toolWindowMeta}>{count}</span>
          )}
        </div>
      </div>

      <ScrollArea className={styles.toolWindowBody}>
        {!selectedFile ? (
          <p className={styles.insightEmpty}>{t('workbench.selectFile')}</p>
        ) : isOutline ? (
          outlineItems.length ? (
            <div className={styles.insightList}>
              {outlineItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={styles.insightItem}
                  title={t('workbench.goToLine', { line: item.line })}
                  onClick={() =>
                    selectedFile ? onGoToLocation(selectedFile.path, item.line, item.column) : null
                  }
                >
                  <span className={styles.insightItemMain}>
                    <span className={styles.insightItemLabel}>{item.label}</span>
                    <span className={styles.insightItemDetail}>{outlineKindLabel(item.kind)}</span>
                  </span>
                  <span className={styles.insightLine}>{item.line}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className={styles.insightEmpty}>{t('workbench.noEditorOutline')}</p>
          )
        ) : problemLocations.length ? (
          <div className={styles.insightList}>
            {problemLocations.map((problem) => (
              <button
                key={problem.id}
                type="button"
                className={styles.insightItem}
                data-severity={problem.severity}
                title={`${problem.path}\n${t('workbench.goToLine', { line: problem.line })}`}
                onClick={() => onGoToLocation(problem.path, problem.line, problem.column)}
              >
                <span className={styles.insightItemMain}>
                  <span className={styles.insightItemLabel}>{problemKindLabel(problem.kind)}</span>
                  <span className={styles.insightItemDetail}>
                    {problem.fileName} ·{' '}
                    {problem.source === 'command' ? `${commandResult?.command ?? ''} · ` : ''}
                    {problem.excerpt || t('workbench.lineCount', { count: problem.line })}
                  </span>
                </span>
                <span className={styles.insightLine}>{problem.line}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className={styles.insightEmpty}>{t('workbench.noEditorProblems')}</p>
        )}
      </ScrollArea>
    </section>
  )
}
