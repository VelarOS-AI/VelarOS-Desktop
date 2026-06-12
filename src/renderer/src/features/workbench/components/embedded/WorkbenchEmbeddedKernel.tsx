import { type ReactElement } from 'react'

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
}

export function WorkbenchEmbeddedKernel({
  model,
  leftMode,
}: WorkbenchEmbeddedKernelProps): ReactElement {
  const { files, changes, editor } = model

  return (
    <>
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

      <section className={styles.ideMainPane}>
        <EditorPanel
          chrome={editor.chrome}
          showTopBar={editor.showTopBar}
          workbenchTheme={editor.workbenchTheme}
          workbenchProject={editor.workbenchProject}
          workbenchEditor={editor.workbenchEditor}
          gitDecorations={editor.gitDecorations}
          selectedFileDiagnostics={editor.selectedFileDiagnostics}
          tabs={editor.tabs}
          diff={editor.diff}
          workspace={editor.workspace}
        />
      </section>
    </>
  )
}
