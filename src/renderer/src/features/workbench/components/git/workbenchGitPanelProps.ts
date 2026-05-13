import type { SystemWorkspaceGitSummary } from '@shared/types'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'

/** Git session snapshot + refresh wiring shared by commit and changes tool windows. */
export interface WorkbenchGitPanelSessionProps {
  sessionId: string
  summary: SystemWorkspaceGitSummary | null
  changeItems: WorkbenchGitChangeItem[]
  hasUnsavedOpenTabs: boolean
  isLoading: boolean
  error: string | null
  selectedFilePath: string | null
  onRefresh: () => Promise<void> | void
}

/** Git props for the workbench Changes tool window (history / branch pane). */
export interface WorkbenchChangesPanelGitProps extends WorkbenchGitPanelSessionProps {
  projectRoot: string
  onRepositoryChanged: () => Promise<void> | void
}
