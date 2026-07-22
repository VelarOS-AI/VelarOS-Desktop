import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react'

import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import { ChromeBrowserIcon } from '@components/brand'
import { WorkbenchAiChangeDiffPanel } from '@/features/workbench/components/aiChanges/WorkbenchAiChangeDiffPanel'
import { WorkbenchAiChangesPanel } from '@/features/workbench/components/aiChanges/WorkbenchAiChangesPanel'
import {
  EditorPanel,
  type WorkbenchEditorPanelAuxiliaryTab,
} from '@/features/workbench/components/editor/EditorPanel'
import { WorkbenchAgentBrowserPanel } from '@/features/workbench/components/editor/WorkbenchAgentBrowserPanel'
import { WorkbenchWebviewDebugPanel } from '@/features/workbench/components/editor/WorkbenchWebviewDebugPanel'
import type {
  WorkbenchEmbeddedKernelLeftMode,
  WorkbenchEmbeddedKernelModel,
} from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
import { WorkbenchEmbeddedSessionChangesPanel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedSessionChangesPanel'
import { FilePanel } from '@/features/workbench/components/files/FilePanel'
import { CommitPanel } from '@/features/workbench/components/git/CommitPanel'
import { WorkbenchIssuesPanel } from '@/features/workbench/components/issues/WorkbenchIssuesPanel'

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
  const { t } = useWorkbenchI18n()
  const { aiChanges, files, changes, editor } = model
  const { debug } = editor
  const selectedAiChangeEntry = aiChanges.selectedEntry
  // 调试 webview 选项卡：tab bar 项复用 auxiliaryTabs，webview 走常驻层保状态。
  const debugAuxiliaryTabs: WorkbenchEditorPanelAuxiliaryTab[] = [
    ...debug.tabs.map((tab) => ({
      id: tab.id,
      title: tab.title,
      label: tab.title,
      icon: <ChromeBrowserIcon size={13} />,
      active: debug.activeTabId === tab.id,
      kind: 'webview-debug',
      content: null,
      onSelect: () => debug.onSelect(tab.id),
      onClose: () => debug.onClose(tab.id),
    })),
    ...(debug.agentBrowser?.visible
      ? [
          {
            id: debug.agentBrowser.id,
            title: debug.agentBrowser.title,
            label: debug.agentBrowser.title,
            icon: <ChromeBrowserIcon size={13} />,
            active: debug.agentBrowser.active,
            kind: 'agent-browser',
            content: null,
            onSelect: debug.agentBrowser.onSelect,
            onClose: debug.agentBrowser.onClose,
          },
        ]
      : []),
  ]
  const aiChangeAuxiliaryTabs: WorkbenchEditorPanelAuxiliaryTab[] = selectedAiChangeEntry
    ? [
        {
          id: `ai-change:${selectedAiChangeEntry.id}`,
          title: selectedAiChangeEntry.path,
          label: selectedAiChangeEntry.path,
          active: true,
          kind: 'ai-change-archive',
          content: (
            <WorkbenchAiChangeDiffPanel
              entry={selectedAiChangeEntry}
              snapshot={aiChanges.selectedSnapshot}
              snapshotError={aiChanges.selectedSnapshotError}
              nextApplyMode={aiChanges.getNextApplyMode(selectedAiChangeEntry)}
              pendingApply={aiChanges.pendingApply?.entryId === selectedAiChangeEntry.id}
              workbenchTheme={editor.workbenchTheme}
              onApply={() => void aiChanges.applyNext(selectedAiChangeEntry)}
            />
          ),
          onSelect: () => undefined,
          onClose: aiChanges.closeSelection,
        },
      ]
    : []
  const hasDebugTabsLayer = !debug.tabs.isEmpty || !!debug.agentBrowser
  const debugTabsLayer = hasDebugTabsLayer ? (
    <div className={styles.webviewDebugLayer}>
      {debug.tabs.map((tab) => (
        <div
          key={tab.id}
          className={styles.webviewDebugLayerItem}
          data-active={debug.activeTabId === tab.id}
        >
          <WorkbenchWebviewDebugPanel
            url={tab.url}
            onNavigate={(url, title) => debug.onNavigate(tab.id, url, title)}
          />
        </div>
      ))}
      {!!debug.agentBrowser && (
        <div
          className={styles.webviewDebugLayerItem}
          data-active={debug.agentBrowser.visible && debug.agentBrowser.active}
        >
          <WorkbenchAgentBrowserPanel
            browserSurface={debug.agentBrowser.browserSurface}
            sessionId={debug.agentBrowser.sessionId}
            onPicked={debug.agentBrowser.onPicked}
            onClose={debug.agentBrowser.onClose}
          />
        </div>
      )}
    </div>
  ) : null
  const editorDiff = {
    ...editor.diff,
    auxiliaryTabs: [
      ...(editor.diff.auxiliaryTabs ?? []),
      ...aiChangeAuxiliaryTabs,
      ...debugAuxiliaryTabs,
    ],
    debugTabsLayer,
  }
  const leftPanel = (
    <div className={styles.leftToolContent}>
      {leftMode === 'files' ? (
        <FilePanel
          tree={files.tree}
          search={files.search}
          git={files.git}
          handlers={files.handlers}
        />
      ) : leftMode === 'ai-changes' ? (
        <WorkbenchAiChangesPanel state={aiChanges} />
      ) : leftMode === 'issues' ? (
        <WorkbenchIssuesPanel projectRoot={model.activeProject.rootPath} />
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
          onDeleteFiles={changes.onDeleteFiles}
        />
      )}
    </div>
  )
  const editorPanel = (
    <section className={styles.ideMainPane} data-tour-id="workbench-editor">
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
        diff={editorDiff}
        workspace={editor.workspace}
      />
    </section>
  )

  if (embeddedChrome)
    return (
      <div
        className={`${styles.workbenchShell} ${styles.embeddedKernelRoot}`}
        data-tour-id="workbench-overview"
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
        <aside className={styles.embeddedFilePane} data-tour-id="workbench-file-tree">
          {leftPanel}
        </aside>
        {embeddedChrome.isFilePanelOpen && (
          <div
            className={styles.embeddedFileResizeHandle}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('workbench.resizeFilePane')}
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
