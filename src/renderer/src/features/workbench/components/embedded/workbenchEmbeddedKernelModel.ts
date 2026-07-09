import type { WorkbenchLanguageServiceDiagnostic } from '@velaros/core/types'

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
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import type {
  WorkbenchEditorProjectBundle,
  WorkbenchEditorSurfaceBundle,
} from '@/features/workbench/types/workbenchSurfaceBundles'

export type WorkbenchEmbeddedKernelLeftMode = 'files' | 'changes'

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
  workspace: WorkbenchEditorPanelWorkspaceProps
}

export interface WorkbenchEmbeddedKernelModel {
  activeProject: WorkbenchProject
  files: WorkbenchEmbeddedFilePanelModel
  changes: WorkbenchEmbeddedChangesPanelModel
  editor: WorkbenchEmbeddedEditorPanelModel
}
