import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from 'react'
import {
  FileIcon,
  GitBranchIcon,
  MagnifyingGlassIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { WorkbenchReadFileResult } from '@shared/types'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchCodeMirrorEditorHandle } from '@/features/workbench/components/editor/WorkbenchCodeMirrorEditor'
import { WorkbenchEditorBreadcrumbBar } from '@/features/workbench/components/editor/WorkbenchEditorBreadcrumbBar'
import { WorkbenchEditorFindBar } from '@/features/workbench/components/editor/WorkbenchEditorFindBar'
import { WorkbenchEditorGoToLineBar } from '@/features/workbench/components/editor/WorkbenchEditorGoToLineBar'
import {
  buildWorkbenchEditorFindMatches,
  getWorkbenchEditorLineCount,
  parseWorkbenchGoToLineInput,
} from '@/features/workbench/models/editor/workbenchEditorModel'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import { buildWorkbenchPathBreadcrumbs } from '@/features/workbench/models/files/workbenchPathModel'
import type { WorkbenchEditorNavigationRequest } from '@/features/workbench/components/editor/WorkbenchCodeInsightPanel'
import { WorkbenchEditorTabBar } from '@/features/workbench/components/editor/WorkbenchEditorTabBar'
import type { WorkbenchGitChangeItem, WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import { WorkbenchGitDiffEditorPanel } from '@/features/workbench/components/git/WorkbenchGitDiffEditorPanel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'

const LazyWorkbenchCodeMirrorEditor = lazy(async () => {
  const module = await import('@/features/workbench/components/editor/WorkbenchCodeMirrorEditor')

  return { default: module.WorkbenchCodeMirrorEditor }
})

interface WorkbenchEditorPanelProps {
  projectName: string
  selectedFilePath: string | null
  selectedFile: WorkbenchReadFileResult | null
  editorContent: string
  openTabs: WorkbenchOpenEditorTab[]
  projectRoot: string
  diffSessionId: string
  activeDiffItem?: WorkbenchGitChangeItem | null
  hasUnsavedChanges: boolean
  canEditSelectedFile: boolean
  projectContextIndex: WorkbenchProjectContextIndex
  isLoadingFile: boolean
  isSavingFile: boolean
  gitDecorations: WorkbenchGitDecorationMap
  onSelectOpenFile: (path: string) => void
  onCloseOpenFile: (path: string) => void
  onCloseOtherOpenFiles: (path: string) => void
  onCloseAllOpenFiles: () => void
  onCloseUnmodifiedOpenFiles: () => void
  onCloseDiffTab?: () => void
  onRevertSelectedFile: () => void
  onSaveSelectedFile: () => void
  onSaveAllOpenFiles: () => void
  onEditorContentChange: (content: string) => void
  onOpenDirectory: (path: string) => void
  onRevealSelectedFile: () => void
  onOpenQuickOpen: () => void
  onToggleGitTool: () => void
  onToggleProblems: () => void
  onCursorPositionChange?: (position: {
    line: number
    column: number
    selection?: {
      startLine: number
      endLine: number
      startColumn: number
      endColumn: number
    }
  }) => void
  navigationRequest?: WorkbenchEditorNavigationRequest | null
}

export function WorkbenchEditorPanel({
  projectName,
  selectedFilePath,
  selectedFile,
  editorContent,
  openTabs,
  projectRoot,
  diffSessionId,
  activeDiffItem = null,
  hasUnsavedChanges,
  canEditSelectedFile,
  projectContextIndex,
  isLoadingFile,
  isSavingFile,
  gitDecorations,
  onSelectOpenFile,
  onCloseOpenFile,
  onCloseOtherOpenFiles,
  onCloseAllOpenFiles,
  onCloseUnmodifiedOpenFiles,
  onCloseDiffTab,
  onRevertSelectedFile,
  onSaveSelectedFile,
  onSaveAllOpenFiles,
  onEditorContentChange,
  onOpenDirectory,
  onRevealSelectedFile,
  onOpenQuickOpen,
  onToggleGitTool,
  onToggleProblems,
  onCursorPositionChange,
  navigationRequest = null,
}: WorkbenchEditorPanelProps): ReactElement {
  const { t } = useI18n()
  const editorRef = useRef<WorkbenchCodeMirrorEditorHandle>(null)
  const [isFindOpen, setIsFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [activeFindIndex, setActiveFindIndex] = useState(0)
  const [hasActiveFindSelection, setHasActiveFindSelection] = useState(false)
  const [isGoToLineOpen, setIsGoToLineOpen] = useState(false)
  const [goToLineInput, setGoToLineInput] = useState('')
  const [tabContextMenu, setTabContextMenu] = useState<{
    path: string
    x: number
    y: number
  } | null>(null)
  const selectedLanguage = selectedFile ? fileLanguage(selectedFile.path) : ''
  const editorLineCount = useMemo(() => getWorkbenchEditorLineCount(editorContent), [editorContent])
  const findMatches = useMemo(
    () => buildWorkbenchEditorFindMatches(editorContent, findQuery),
    [editorContent, findQuery]
  )
  const breadcrumbItems = useMemo(
    () => buildWorkbenchPathBreadcrumbs(selectedFilePath, projectName),
    [projectName, selectedFilePath]
  )
  const goToLineTarget = useMemo(
    () => parseWorkbenchGoToLineInput(goToLineInput, editorLineCount),
    [editorLineCount, goToLineInput]
  )
  const dirtyTabCount = useMemo(
    () => openTabs.filter((tab) => tab.content !== tab.file.content).length,
    [openTabs]
  )
  const shortcutModifier =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'

  function selectFindMatch(index: number): void {
    if (!findMatches.length) {
      return
    }

    const nextIndex = (index + findMatches.length) % findMatches.length
    const match = findMatches[nextIndex]
    setActiveFindIndex(nextIndex)
    setHasActiveFindSelection(true)
    editorRef.current?.selectRange(match.start, match.end)
    onCursorPositionChange?.({ line: match.line, column: match.column })
  }

  function openFindBar(): void {
    if (!selectedFile) {
      return
    }

    setIsGoToLineOpen(false)
    setIsFindOpen(true)
    setActiveFindIndex(0)
    setHasActiveFindSelection(false)
  }

  function closeFindBar(): void {
    setIsFindOpen(false)
    setFindQuery('')
    setActiveFindIndex(0)
    setHasActiveFindSelection(false)
    editorRef.current?.focus()
  }

  function updateFindQuery(query: string): void {
    setFindQuery(query)
    setActiveFindIndex(0)
    setHasActiveFindSelection(false)
  }

  function openGoToLineBar(): void {
    if (!selectedFile) {
      return
    }

    setIsFindOpen(false)
    setIsGoToLineOpen(true)
    setGoToLineInput('')
  }

  function closeGoToLineBar(): void {
    setIsGoToLineOpen(false)
    setGoToLineInput('')
    editorRef.current?.focus()
  }

  function submitGoToLine(): void {
    if (!goToLineTarget) {
      return
    }

    const target = goToLineTarget
    closeGoToLineBar()
    window.requestAnimationFrame(() => editorRef.current?.moveToLine(target.line, target.column))
  }

  function openTabContextMenu(path: string, event: MouseEvent): void {
    event.preventDefault()
    event.stopPropagation()
    setTabContextMenu({
      path,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 188)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 168)),
    })
  }

  function runTabContextAction(action: () => void): void {
    setTabContextMenu(null)
    action()
  }

  useEffect(() => {
    onCursorPositionChange?.({ line: 1, column: 1 })
    setIsGoToLineOpen(false)
    setGoToLineInput('')
    setActiveFindIndex(0)
    setHasActiveFindSelection(false)
  }, [onCursorPositionChange, selectedFilePath])

  useEffect(() => {
    if (activeFindIndex >= findMatches.length) {
      setActiveFindIndex(0)
    }
  }, [activeFindIndex, findMatches.length])

  useEffect(() => {
    if (!navigationRequest || !selectedFile) {
      return
    }

    window.requestAnimationFrame(() => {
      editorRef.current?.moveToLine(navigationRequest.line, navigationRequest.column)
    })
  }, [navigationRequest, selectedFile])

  useEffect(() => {
    if (!tabContextMenu) {
      return
    }

    const close = (): void => setTabContextMenu(null)
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close()
      }
    }

    window.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [tabContextMenu])

  return (
    <section className={styles.editorPanel}>
      <WorkbenchEditorTabBar
        openTabs={openTabs}
        selectedFilePath={selectedFilePath}
        selectedFile={activeDiffItem ? null : selectedFile}
        hasUnsavedChanges={activeDiffItem ? false : hasUnsavedChanges}
        canEditSelectedFile={activeDiffItem ? false : canEditSelectedFile}
        isSavingFile={isSavingFile}
        dirtyTabCount={dirtyTabCount}
        gitDecorations={gitDecorations}
        diffTabItem={activeDiffItem}
        tabContextMenu={tabContextMenu}
        onOpenTabContextMenu={openTabContextMenu}
        onRunTabContextAction={runTabContextAction}
        onSelectOpenFile={onSelectOpenFile}
        onCloseOpenFile={onCloseOpenFile}
        onCloseOtherOpenFiles={onCloseOtherOpenFiles}
        onCloseAllOpenFiles={onCloseAllOpenFiles}
        onCloseUnmodifiedOpenFiles={onCloseUnmodifiedOpenFiles}
        onSelectDiffTab={() => undefined}
        onCloseDiffTab={onCloseDiffTab}
        onSaveAllOpenFiles={onSaveAllOpenFiles}
      />
      {activeDiffItem ? (
        <WorkbenchGitDiffEditorPanel
          sessionId={diffSessionId}
          projectRoot={projectRoot}
          item={activeDiffItem}
        />
      ) : (
        <>
          <WorkbenchEditorBreadcrumbBar
            selectedFilePath={selectedFilePath}
            breadcrumbItems={breadcrumbItems}
            onSelectOpenFile={onSelectOpenFile}
            onOpenDirectory={onOpenDirectory}
            onRevealSelectedFile={onRevealSelectedFile}
          />
          {isFindOpen && selectedFile ? (
            <WorkbenchEditorFindBar
              findQuery={findQuery}
              findMatches={findMatches}
              activeFindIndex={activeFindIndex}
              hasActiveFindSelection={hasActiveFindSelection}
              onFindQueryChange={updateFindQuery}
              onClose={closeFindBar}
              onSelectMatch={selectFindMatch}
            />
          ) : null}
          {isGoToLineOpen && selectedFile ? (
            <WorkbenchEditorGoToLineBar
              goToLineInput={goToLineInput}
              editorLineCount={editorLineCount}
              goToLineTarget={goToLineTarget}
              onGoToLineInputChange={setGoToLineInput}
              onSubmit={submitGoToLine}
              onClose={closeGoToLineBar}
            />
          ) : null}
          <div className={styles.editorScroll}>
            {isLoadingFile ? (
              <p className={styles.editorPlaceholder}>{t('workbench.loadingFile')}</p>
            ) : selectedFile ? (
              <Suspense
                fallback={<p className={styles.editorPlaceholder}>{t('workbench.loadingFile')}</p>}
              >
                <LazyWorkbenchCodeMirrorEditor
                  ref={editorRef}
                  path={selectedFile.path}
                  language={selectedLanguage}
                  value={editorContent}
                  readOnly={!canEditSelectedFile || selectedFile.truncated}
                  disabled={isSavingFile}
                  projectContextIndex={projectContextIndex}
                  onChange={onEditorContentChange}
                  onCursorPositionChange={onCursorPositionChange}
                  onOpenFind={openFindBar}
                  onOpenGoToLine={openGoToLineBar}
                  onSave={onSaveSelectedFile}
                />
              </Suspense>
            ) : (
              <div className={styles.editorEmpty}>
                <FileIcon size={28} />
                <div className={styles.editorEmptyCopy}>
                  <p>{t('workbench.editorEmptyTitle')}</p>
                  <span>{t('workbench.editorEmptyDescription')}</span>
                </div>
                <div className={styles.editorEmptyShortcuts}>
                  <button type="button" onClick={onOpenQuickOpen}>
                    <MagnifyingGlassIcon size={15} />
                    <span>{t('workbench.globalSearchFiles')}</span>
                    <kbd>{shortcutModifier} P</kbd>
                  </button>
                  <button type="button" onClick={onToggleProblems}>
                    <WarningCircleIcon size={15} />
                    <span>{t('workbench.editorEmptyProblems')}</span>
                    <kbd>{shortcutModifier} Shift I</kbd>
                  </button>
                  <button type="button" onClick={onToggleGitTool}>
                    <GitBranchIcon size={15} />
                    <span>{t('workbench.editorEmptyGit')}</span>
                    <kbd>{shortcutModifier} Shift G</kbd>
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
