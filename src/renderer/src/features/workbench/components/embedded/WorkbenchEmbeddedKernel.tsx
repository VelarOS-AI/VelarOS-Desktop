import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'

import { EditorPanel } from '@/features/workbench/components/editor/EditorPanel'
import type {
  WorkbenchEmbeddedKernelLeftMode,
  WorkbenchEmbeddedKernelModel,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
import { WorkbenchEmbeddedSessionChangesPanel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedSessionChangesPanel'
import { FilePanel } from '@/features/workbench/components/files/FilePanel'
import { CommitPanel } from '@/features/workbench/components/git/CommitPanel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchEmbeddedKernelProps {
  model: WorkbenchEmbeddedKernelModel
  leftMode: WorkbenchEmbeddedKernelLeftMode
  embeddedChrome?: WorkbenchEmbeddedKernelChrome
}

interface WorkbenchEmbeddedKernelChrome {
  filePanelWidth: number
  isFilePanelOpen: boolean
  isFilePanelInline: boolean
  onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export function WorkbenchEmbeddedKernel({
  embeddedChrome,
  model,
  leftMode,
}: WorkbenchEmbeddedKernelProps): ReactElement {
  const { files, changes, editor } = model
  const leftPanel = (
    <div className={styles.leftToolContent}>
      {leftMode === 'files' ? (
        <FilePanel
          tree={files.tree}
          search={files.search}
          git={files.git}
          handlers={files.handlers}
        />
      ) : changes.kind === 'session' ? (
        <WorkbenchEmbeddedSessionChangesPanel
          entries={changes.entries}
          selectedFilePath={changes.selectedFilePath}
          onOpenFile={changes.onOpenFile}
        />
      ) : (
        <CommitPanel
          git={changes.git}
          onOpenDiff={changes.onOpenDiff}
          onOpenFile={changes.onOpenFile}
        />
      )}
    </div>
  )
  const editorPanel = (
    <section className={styles.ideMainPane}>
      <EditorPanel
        chrome={editor.chrome}
        showTopBar={editor.showTopBar}
        workbenchTheme={editor.workbenchTheme}
        workbenchProject={editor.workbenchProject}
        workbenchEditor={editor.workbenchEditor}
        gitDecorations={editor.gitDecorations}
        selectedFileDiagnostics={editor.selectedFileDiagnostics}
        isSelectedFileDiagnosticsPending={editor.isSelectedFileDiagnosticsPending}
        tabs={editor.tabs}
        diff={editor.diff}
        workspace={editor.workspace}
      />
    </section>
  )

  if (embeddedChrome) return (
    <div
      className={`${styles.workbenchShell} ${styles.embeddedKernelRoot}`}
      data-file-panel-open={embeddedChrome.isFilePanelOpen}
      data-file-panel-inline={embeddedChrome.isFilePanelInline}
      data-workbench-theme={editor.workbenchTheme}
      data-workbench-density="compact"
      style={
        {
          '--workbench-embedded-file-pane-width': `${embeddedChrome.filePanelWidth}px`,
        } as CSSProperties
      }
    >
      <aside className={styles.embeddedFilePane}>{leftPanel}</aside>
      {embeddedChrome.isFilePanelOpen && (
        <div
          className={styles.embeddedFileResizeHandle}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize file panel"
          onPointerDown={embeddedChrome.onFilePanelResizePointerDown}
        />
      )}
      {editorPanel}
    </div>
  )

  return (
    <>
      {leftPanel}
      {editorPanel}
    </>
  )
}
