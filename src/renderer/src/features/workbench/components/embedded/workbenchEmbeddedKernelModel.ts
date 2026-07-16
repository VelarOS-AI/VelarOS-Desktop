import type {
  BrowserElementSelection,
  WorkbenchLanguageServiceDiagnostic,
} from '@velaros/core/types'

import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import type { TopToolbarProps } from '@/features/workbench/components/chrome/TopToolbar'
import type {
  WorkbenchEditorPanelDiffProps,
  WorkbenchEditorPanelTabsProps,
  WorkbenchEditorPanelWorkspaceProps,
} from '@/features/workbench/components/editor/EditorPanel'
import type {
  WorkbenchFilePanelGitControlProps,
  WorkbenchFilePanelHandlersProps,
  WorkbenchFilePanelSearchProps,
  WorkbenchFilePanelTreeProps,
} from '@/features/workbench/components/files/FilePanel'
import type { CommitPanelProps } from '@/features/workbench/components/git/CommitPanel'
import type { WorkbenchAiChangeArchiveState } from '@/features/workbench/hooks/useWorkbenchAiChangeArchive'
import type { WorkbenchDebugTab } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import type {
  WorkbenchEditorProjectBundle,
  WorkbenchEditorSurfaceBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'

export type WorkbenchEmbeddedKernelLeftMode = 'ai-changes' | 'files' | 'changes' | 'issues'

export interface WorkbenchEmbeddedFilePanelModel {
  tree: WorkbenchFilePanelTreeProps
  search: WorkbenchFilePanelSearchProps
  git?: WorkbenchFilePanelGitControlProps
  handlers: WorkbenchFilePanelHandlersProps
}

export interface WorkbenchEmbeddedCommitPanelModel {
  kind: 'commit'
  git: CommitPanelProps['git']
  onOpenDiff: CommitPanelProps['onOpenDiff']
  onOpenFile: CommitPanelProps['onOpenFile']
  onDeleteFiles: CommitPanelProps['onDeleteFiles']
}

export interface WorkbenchEmbeddedSessionChangeItem {
  key: string
  source: 'edit-log' | 'tool-result'
  toolCallId: string
  toolName: string
  path: string
  changeId: string
  added: number
  removed: number
  created: boolean
}

export interface WorkbenchEmbeddedSessionChangesPanelModel {
  kind: 'session'
  entries: WorkbenchEmbeddedSessionChangeItem[]
  selectedFilePath: Nullable<string>
  onOpenFile: (path: string) => Promise<void> | void
}

export type WorkbenchEmbeddedChangesPanelModel =
  | WorkbenchEmbeddedCommitPanelModel
  | WorkbenchEmbeddedSessionChangesPanelModel

/** 编辑区内置 webview 调试选项卡的原始数据，JSX 由 kernel 组件构建。 */
export interface WorkbenchEmbeddedDebugTabsModel {
  tabs: WorkbenchDebugTab[]
  activeTabId: Nullable<string>
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNavigate: (id: string, url: string, title?: string) => void
  agentBrowser?: LooseOptional<{
    id: string
    sessionId: string
    title: string
    visible: boolean
    active: boolean
    browserSurface: ChatBrowserWorkspaceSurfaceModel
    onSelect: () => void
    onClose: () => void
    onPicked: (selection: BrowserElementSelection) => void
  }>
}

export interface WorkbenchEmbeddedEditorPanelModel {
  chrome: TopToolbarProps
  showTopBar?: boolean
  workbenchTheme: WorkbenchThemeId
  workbenchProject: WorkbenchEditorProjectBundle
  workbenchEditor: WorkbenchEditorSurfaceBundle
  gitDecorations: WorkbenchGitDecorationMap
  selectedFileDiagnostics: readonly WorkbenchLanguageServiceDiagnostic[]
  isSelectedFileDiagnosticsPending: boolean
  tabs: WorkbenchEditorPanelTabsProps
  diff: WorkbenchEditorPanelDiffProps
  debug: WorkbenchEmbeddedDebugTabsModel
  workspace: WorkbenchEditorPanelWorkspaceProps
}

export interface WorkbenchEmbeddedKernelModel {
  activeProject: WorkbenchProject
  aiChanges: WorkbenchAiChangeArchiveState
  files: WorkbenchEmbeddedFilePanelModel
  changes: WorkbenchEmbeddedChangesPanelModel
  editor: WorkbenchEmbeddedEditorPanelModel
}
