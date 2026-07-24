/**
 * 独立工作台主界面拼装（考古自 desktop 同名件的片2 裁形）：左侧工具栏（项目视图）、
 * 文件面 + 编辑器中央装配、状态栏与 QuickOpen。仅消费 `useWorkbenchPageContext` 的 model，
 * 保留的 DOM/CSS 与原文逐字一致。
 *
 * 相对 desktop 原文裁掉的面（复活批次）：右侧 chat 面板 + RightToolStrip（Phase 3）、
 * 底部 CommandPanel/ChangesPanel/CodeInsightPanel 工具窗与左栏 commit/ai-changes/issues
 * 工具按钮（片4 git 面 / 片5 终端与 chrome / Phase 3 AI 面）、设置对话框（片5）、
 * AI 索引三连对话框与 CodeGraph（Phase 3；独立宿主 codeGraphAvailable 恒 false）、
 * AI 接管护盾（Phase 3 editor command 链）。
 */
import { type ReactElement } from 'react'
import { FolderIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { StatusBar } from './components/chrome/StatusBar'
import { WorkbenchEmbeddedKernel } from './components/embedded/WorkbenchEmbeddedKernel'
import {
  buildStandaloneWorkbenchEditorChrome,
  buildStandaloneWorkbenchEmbeddedKernelModel,
} from './components/embedded/workbenchEmbeddedKernelAdapter'
import { QuickOpen } from './components/project/QuickOpen'
import styles from './styles/workbenchPageStyles'
import { useWorkbenchPageContext } from './WorkbenchPageModelContext'

export function StandaloneWorkbenchPagePresentation(): ReactElement {
  const model = useWorkbenchPageContext()
  const { workbench, surface, layout, workbenchPreferences, editorNavigation, automation, chrome } =
    model
  const { t, shellStyle, projectAiIndexSkipped, codeGraphAvailable, macTitleInset, commandStatusLabel } =
    chrome

  if (!workbench.activeProject) return <main className={styles.root} />

  const editorChrome = buildStandaloneWorkbenchEditorChrome(model)
  const embeddedKernelModel = buildStandaloneWorkbenchEmbeddedKernelModel(model, editorChrome)

  return (
    <main className={styles.root}>
      <div
        className={styles.workbenchShell}
        data-standalone="true"
        data-mac-title-inset={macTitleInset}
        data-right-tool-open={surface.isRightToolOpen}
        data-command-panel-open={!surface.isCommandPanelCollapsed}
        data-workbench-theme={workbenchPreferences.preferences.theme}
        data-velar-theme-scope={workbenchPreferences.preferences.theme}
        data-workbench-density={workbenchPreferences.preferences.density}
        data-workbench-accent={workbenchPreferences.preferences.accent}
        data-workbench-viewport={layout.viewportProfile}
        data-ai-automation-active={!!automation.state}
        style={shellStyle}
      >
        <section className={styles.ideBody} data-right-tool-open={surface.isRightToolOpen}>
          <aside className={styles.leftToolPane}>
            <div
              className={styles.leftToolRailColumn}
              role="navigation"
              aria-label={t('workbench.leftToolWindows')}
            >
              <div className={styles.leftToolRailTop}>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.leftToolButton}
                  title={t('workbench.projectView')}
                  label={t('workbench.projectView')}
                  data-active={surface.activeLeftTool === 'project'}
                  onClick={() => surface.setActiveLeftTool('project')}
                >
                  <FolderIcon size={18} weight="duotone" />
                </IconButton>
              </div>
            </div>
          </aside>
          <WorkbenchEmbeddedKernel
            model={embeddedKernelModel}
            leftMode="files"
            embeddedChrome={{
              filePanelWidth: layout.filePaneWidth,
              isFilePanelOpen: true,
              isFilePanelInline: true,
              onFilePanelResizePointerDown: (event) => layout.beginResizePane('file', event),
            }}
          />
        </section>
        <StatusBar
          projectName={workbench.activeProject.name}
          selectedFilePath={
            editorNavigation.diffItem?.path ??
            editorNavigation.lightTab?.path ??
            workbench.selectedFilePath
          }
          cursorPosition={editorNavigation.cursorPosition}
          hasUnsavedChanges={
            editorNavigation.diffItem || editorNavigation.lightTab
              ? false
              : workbench.hasUnsavedChanges
          }
          isSavingFile={workbench.isSavingFile}
          openFileCount={workbench.openTabs.length}
          commandStatusLabel={commandStatusLabel}
          isIndexingProject={workbench.isIndexingProject}
          projectAiIndexStatus={workbench.projectAiIndexStatus}
          projectAiIndexSkipped={projectAiIndexSkipped}
          codeGraphAvailable={codeGraphAvailable}
          onOpenProjectAiIndexDetails={() => model.dialogs.setAiIndexDetailsOpen(true)}
        />
      </div>
      <QuickOpen
        isOpen={surface.isQuickOpenOpen}
        activeProject={workbench.activeProject}
        openTabs={workbench.openTabs}
        onClose={surface.closeQuickOpen}
        onOpenLocation={(path, line, column) =>
          void editorNavigation.goToLocation(path, line, column)
        }
      />
    </main>
  )
}
