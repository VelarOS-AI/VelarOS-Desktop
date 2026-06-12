import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, ListBulletsIcon, WarningCircleIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { WorkbenchProblemSeverityIcon } from '@/features/workbench/components/editor/WorkbenchProblemSeverityIcon'
import type { WorkbenchLanguageServiceInsights } from '@/features/workbench/hooks/useWorkbenchLanguageServiceInsights'
import {
  buildWorkbenchProblemLocations,
  formatWorkbenchProblemDisplayMessage,
  groupWorkbenchProblemsByFile,
  type WorkbenchProblemLocation,
  type WorkbenchProblemLocationKind,
  type WorkbenchProblemLocationSeverity,
} from '@/features/workbench/models/editor/workbenchCodeInsightModel'
import {
  buildWorkbenchEditorOutline,
  type WorkbenchEditorOutlineKind,
} from '@/features/workbench/models/editor/workbenchEditorModel'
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
  projectRoot?: LooseOptional<string>
  hideHeader?: boolean
  activeProblemId?: LooseOptional<string>
  onActiveProblemChange?: (problem: WorkbenchProblemLocation) => void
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
  projectRoot = null,
  hideHeader = false,
  activeProblemId = null,
  onActiveProblemChange,
  onGoToLocation,
}: CodeInsightPanelProps): ReactElement {
  const { t } = useI18n()
  const [collapsedFilePaths, setCollapsedFilePaths] = useState<ReadonlySet<string>>(() => new Set())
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
  const problemFileGroups = useMemo(
    () => groupWorkbenchProblemsByFile(problemLocations, projectRoot),
    [problemLocations, projectRoot]
  )
  const isOutline = mode === 'outline'
  const title = isOutline ? t('workbench.editorOutline') : t('workbench.editorProblems')
  const count = isOutline ? outlineItems.length : problemLocations.length

  useEffect(() => {
    setCollapsedFilePaths(new Set())
  }, [selectedFilePath])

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

  function problemSeverityIcon(problem: WorkbenchProblemLocation): ReactElement {
    const kind = problem.isSpelling
      ? 'spelling'
      : problem.severity === 'error'
        ? 'error'
        : problem.severity === 'warning' || problem.isUnused
          ? 'warning'
          : 'hint'

    return <WorkbenchProblemSeverityIcon kind={kind} className={styles.problemItemIcon} />
  }

  function problemItemSeverity(problem: WorkbenchProblemLocation): WorkbenchProblemLocationSeverity {
    if (problem.isSpelling) return 'hint'
    if (problem.isUnused) return 'warning'
    return problem.severity
  }

  function problemTooltip(problem: WorkbenchProblemLocation): string {
    return [
      problemKindLabel(problem.kind),
      `${problem.path}:${problem.line}:${problem.column}`,
      formatWorkbenchProblemDisplayMessage(problem),
      t('workbench.goToLine', { line: problem.line }),
    ].join('\n')
  }

  function toggleFileGroup(path: string): void {
    setCollapsedFilePaths((current) => {
      const next = new Set(current)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }

      return next
    })
  }

  function handleProblemSelect(problem: WorkbenchProblemLocation): void {
    onActiveProblemChange?.(problem)
    onGoToLocation(problem.path, problem.line, problem.column)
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
          <div className={styles.problemTree}>
            {problemFileGroups.map((group) => {
              const isCollapsed = collapsedFilePaths.has(group.path)

              return (
                <div key={group.path} className={styles.problemFileGroup}>
                  <button
                    type="button"
                    className={styles.problemFileHeader}
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleFileGroup(group.path)}
                  >
                    <span className={styles.problemFileDisclosure} aria-hidden>
                      {isCollapsed ? <CaretRightIcon size={12} /> : <CaretDownIcon size={12} />}
                    </span>
                    <span className={styles.problemFileIcon}>
                      <FileTypeIcon fileName={group.fileName} size={14} />
                    </span>
                    <span className={styles.problemFileName}>{group.fileName}</span>
                    {group.directoryPath ? (
                      <span className={styles.problemFilePath}>{group.directoryPath}</span>
                    ) : null}
                    <span className={styles.problemFileCount}>
                      {t('workbench.fileProblemCount', { count: group.problems.length })}
                    </span>
                  </button>
                  {isCollapsed ? null : (
                    <div className={styles.problemFileRows}>
                      {group.problems.map((problem) => (
                        <button
                          key={problem.id}
                          type="button"
                          className={styles.problemItem}
                          data-severity={problem.isSpelling ? 'spelling' : problemItemSeverity(problem)}
                          data-selected={activeProblemId === problem.id ? 'true' : undefined}
                          data-muted={problem.isUnused ? 'true' : undefined}
                          title={problemTooltip(problem)}
                          onClick={() => handleProblemSelect(problem)}
                        >
                          {problemSeverityIcon(problem)}
                          <span className={styles.problemItemMessage}>
                            {formatWorkbenchProblemDisplayMessage(problem)}
                          </span>
                          <span className={styles.problemItemLine}>:{problem.line}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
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
