import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { type ReactElement, useMemo } from 'react'
import { ListBulletsIcon, WarningCircleIcon } from '@phosphor-icons/react'

import {
  buildWorkbenchProblemLocations,
  type WorkbenchProblemLocationKind,
} from '@/features/workbench/models/editor/workbenchCodeInsightModel'
import {
  buildWorkbenchEditorOutline,
  type WorkbenchEditorOutlineKind,
} from '@/features/workbench/models/editor/workbenchEditorModel'
import type { WorkbenchLanguageServiceInsights } from '@/features/workbench/hooks/useWorkbenchLanguageServiceInsights'
import type {
  WorkbenchCommandBundle,
  WorkbenchEditorDocumentBundle,
  WorkbenchSelectionBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type CodeInsightMode = 'outline' | 'problems'

interface CodeInsightPanelProps {
  mode: CodeInsightMode
  workbenchSelection: WorkbenchSelectionBundle
  workbenchEditor: Pick<WorkbenchEditorDocumentBundle, 'editorContent' | 'openTabs'>
  workbenchCommand: Pick<WorkbenchCommandBundle, 'commandResult'>
  languageServiceInsights?: LooseOptional<WorkbenchLanguageServiceInsights>
  hideHeader?: boolean
  onGoToLocation: (path: string, line: number, column?: number) => void
}

export interface EditorNavigationRequest {
  id: number
  line: number
  column?: number
}

export function CodeInsightPanel({
  mode,
  workbenchSelection: { selectedFile, selectedFilePath },
  workbenchEditor: { editorContent, openTabs },
  workbenchCommand: { commandResult },
  languageServiceInsights = null,
  hideHeader = false,
  onGoToLocation,
}: CodeInsightPanelProps): ReactElement {
  const { t } = useI18n()
  const outlineItems = useMemo(
    () =>
      selectedFile
        ? buildWorkbenchEditorOutline(
            editorContent,
            selectedFile.path,
            languageServiceInsights?.documentSymbols
          )
        : [],
    [editorContent, languageServiceInsights?.documentSymbols, selectedFile]
  )
  const problemLocations = useMemo(
    () =>
      buildWorkbenchProblemLocations({
        commandResult,
        openTabs,
        selectedFilePath,
        diagnosticsByPath: languageServiceInsights?.diagnosticsByPath,
      }),
    [commandResult, languageServiceInsights?.diagnosticsByPath, openTabs, selectedFilePath]
  )
  const isOutline = mode === 'outline'
  const title = isOutline ? t('workbench.editorOutline') : t('workbench.editorProblems')
  const count = isOutline ? outlineItems.length : problemLocations.length

  function outlineKindLabel(kind: WorkbenchEditorOutlineKind): string {
    switch (kind) {
      case 'class': {
        return t('workbench.outlineKindClass')
      }
      case 'constant': {
        return t('workbench.outlineKindConstant')
      }
      case 'enum': {
        return t('workbench.outlineKindEnum')
      }
      case 'function': {
        return t('workbench.outlineKindFunction')
      }
      case 'heading': {
        return t('workbench.outlineKindHeading')
      }
      case 'interface': {
        return t('workbench.outlineKindInterface')
      }
      case 'method': {
        return t('workbench.outlineKindMethod')
      }
      default: {
        return t('workbench.outlineKindType')
      }
    }
  }

  function problemKindLabel(kind: WorkbenchProblemLocationKind): string {
    switch (kind) {
      case 'console': {
        return t('workbench.problemConsole')
      }
      case 'debugger': {
        return t('workbench.problemDebugger')
      }
      case 'todo': {
        return t('workbench.problemTodo')
      }
      case 'command': {
        return t('workbench.problemCommand')
      }
      case 'diagnostic': {
        return t('workbench.problemDiagnostic')
      }
      default: {
        return t('workbench.problemTrailingWhitespace')
      }
    }
  }

  return (
    <section className={styles.toolWindowPanel}>
      {hideHeader ? null : (
        <div className={styles.toolWindowHeader}>
          <div className={styles.toolWindowTitleGroup}>
            {isOutline ? <ListBulletsIcon size={15} /> : <WarningCircleIcon size={15} />}
            <Title level={5} className={styles.toolWindowTitle}>
              {title}
            </Title>
            {isOutline && !selectedFile ? null : (
              <Text className={styles.toolWindowMeta} tone="caption">
                {count}
              </Text>
            )}
          </div>
        </div>
      )}

      <ScrollArea className={styles.toolWindowBody}>
        {!selectedFile ? (
          <Paragraph tone="muted" spacing="none" className={styles.insightEmpty}>
            {t('workbench.selectFile')}
          </Paragraph>
        ) : isOutline ? (
          outlineItems.length ? (
            <div className={styles.insightList}>
              {outlineItems.map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  size="block"
                  className={styles.insightItem}
                  title={t('workbench.goToLine', { line: item.line })}
                  onClick={() =>
                    selectedFile ? onGoToLocation(selectedFile.path, item.line, item.column) : null
                  }
                >
                  <span
                    className={styles.insightItemMain}
                    style={item.depth ? { paddingLeft: `${Math.min(item.depth, 6) * 12}px` } : undefined}
                  >
                    <Text truncate className={styles.insightItemLabel}>
                      {item.label}
                    </Text>
                    <Text truncate tone="caption" className={styles.insightItemDetail}>
                      {outlineKindLabel(item.kind)}
                    </Text>
                  </span>
                  <Text className={styles.insightLine} tone="caption">
                    {item.line}
                  </Text>
                </Button>
              ))}
            </div>
          ) : (
            <Paragraph tone="muted" spacing="none" className={styles.insightEmpty}>
              {t('workbench.noEditorOutline')}
            </Paragraph>
          )
        ) : problemLocations.length ? (
          <div className={styles.insightList}>
            {problemLocations.map((problem) => (
              <Button
                key={problem.id}
                variant="ghost"
                size="block"
                className={styles.insightItem}
                data-severity={problem.severity}
                title={`${problem.path}\n${t('workbench.goToLine', { line: problem.line })}`}
                onClick={() => onGoToLocation(problem.path, problem.line, problem.column)}
              >
                <span className={styles.insightItemMain}>
                  <Text truncate className={styles.insightItemLabel}>
                    {problemKindLabel(problem.kind)}
                  </Text>
                  <Text truncate tone="caption" className={styles.insightItemDetail}>
                    {problem.fileName} ·{' '}
                    {problem.source === 'command' ? `${commandResult?.command ?? ''} · ` : ''}
                    {problem.excerpt || t('workbench.lineCount', { count: problem.line })}
                  </Text>
                </span>
                <Text className={styles.insightLine} tone="caption">
                  {problem.line}
                </Text>
              </Button>
            ))}
          </div>
        ) : (
          <Paragraph tone="muted" spacing="none" className={styles.insightEmpty}>
            {t('workbench.noEditorProblems')}
          </Paragraph>
        )}
      </ScrollArea>
    </section>
  )
}
