/** Workbench feature 公开出口：页面与跨 feature 引用请优先从这里导入。 */
export { ActionPanel } from '@/features/workbench/components/actions/ActionPanel'
export { CodeInsightPanel } from '@/features/workbench/components/editor/CodeInsightPanel'
export { ChangesPanel } from '@/features/workbench/components/git/ChangesPanel'
export { CommitPanel } from '@/features/workbench/components/git/CommitPanel'
export { CommandPanel } from '@/features/workbench/components/terminal/CommandPanel'
export { FilePanel } from '@/features/workbench/components/files/FilePanel'
export { ProjectManager } from '@/features/workbench/components/project/ProjectManager'
export { QuickOpen } from '@/features/workbench/components/project/QuickOpen'
export { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
export { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
export {
  TopToolbar,
  WorkbenchTopLeading,
  WorkbenchTopTrailing,
  type TopToolbarProps,
} from '@/features/workbench/components/chrome/TopToolbar'
export { useWorkbenchController } from '@/features/workbench/hooks/useWorkbenchController'
export { useWorkbenchEditorNavigationState } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
export { useWorkbenchGitState } from '@/features/workbench/hooks/useWorkbenchGitState'
export { useWorkbenchKeyboardShortcuts } from '@/features/workbench/hooks/useWorkbenchKeyboardShortcuts'
export { useWorkbenchLayoutController } from '@/features/workbench/hooks/useWorkbenchLayoutController'
export { useWorkbenchProjectController } from '@/features/workbench/hooks/useWorkbenchProjectController'
export { useWorkbenchProjectWindowActions } from '@/features/workbench/hooks/useWorkbenchProjectWindowActions'
export { useWorkbenchStandaloneProjectSync } from '@/features/workbench/hooks/useWorkbenchStandaloneProjectSync'
export { useWorkbenchSurfaceState } from '@/features/workbench/hooks/useWorkbenchSurfaceState'
export { useWorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
export { useWorkbenchAgentWorkspaceSignalsReporting } from '@/features/workbench/hooks/useWorkbenchAgentWorkspaceSignalsReporting'
export { getWorkbenchCommandStatusLabel } from '@/features/workbench/models/commands/workbenchCommandStatusModel'
export { buildWorkbenchContentSearchMatches } from '@/features/workbench/models/files/workbenchContentSearchModel'
export { useWorkbenchChatActionBridge } from '@/features/workbench/hooks/useWorkbenchChatActionBridge'
