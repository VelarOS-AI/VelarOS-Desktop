/** Workbench feature 公开出口：页面与跨 feature 引用请优先从这里导入。 */
export { ActionPanel } from '@/features/workbench/components/actions/ActionPanel'
export { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
export { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
export { WorkbenchTopBar } from '@/features/workbench/components/chrome/WorkbenchTopBar'
export {
  TopToolbar,
  type TopToolbarProps,
  WorkbenchTopLeading,
  WorkbenchTopTrailing,
} from '@/features/workbench/components/chrome/TopToolbar'
export { CodeInsightPanel } from '@/features/workbench/components/editor/CodeInsightPanel'
export { FilePanel } from '@/features/workbench/components/files/FilePanel'
export { ChangesPanel } from '@/features/workbench/components/git/ChangesPanel'
export { CommitPanel } from '@/features/workbench/components/git/CommitPanel'
export { ProjectManager } from '@/features/workbench/components/project/ProjectManager'
export { QuickOpen } from '@/features/workbench/components/project/QuickOpen'
export { CommandPanel } from '@/features/workbench/components/terminal/CommandPanel'
export {
  type LightEditorPageModel,
  useLightEditorPageModel,
} from '@/features/workbench/hooks/useLightEditorPageModel'
export { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'
export { useWorkbenchAgentSurface } from '@/features/workbench/hooks/useWorkbenchAgentSurface'
export { useWorkbenchAgentWorkspaceSignalsReporting } from '@/features/workbench/hooks/useWorkbenchAgentWorkspaceSignalsReporting'
export { useWorkbenchChatActionBridge } from '@/features/workbench/hooks/useWorkbenchChatActionBridge'
export { useWorkbenchChatChangePreview } from '@/features/workbench/hooks/useWorkbenchChatChangePreview'
export { useWorkbenchController } from '@/features/workbench/hooks/useWorkbenchController'
export { useWorkbenchEditorNavigationState } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
export { useWorkbenchGitChangeActions } from '@/features/workbench/hooks/useWorkbenchGitChangeActions'
export { useWorkbenchGitState } from '@/features/workbench/hooks/useWorkbenchGitState'
export { useWorkbenchKeyboardShortcuts } from '@/features/workbench/hooks/useWorkbenchKeyboardShortcuts'
export { useWorkbenchKeymapController } from '@/features/workbench/hooks/useWorkbenchKeymapController'
export { useWorkbenchLayoutController } from '@/features/workbench/hooks/useWorkbenchLayoutController'
export { useWorkbenchPreferences } from '@/features/workbench/hooks/useWorkbenchPreferences'
export { useWorkbenchProjectController } from '@/features/workbench/hooks/useWorkbenchProjectController'
export { useWorkbenchProjectGitSettings } from '@/features/workbench/hooks/useWorkbenchProjectGitSettings'
export { useWorkbenchProjectWindowActions } from '@/features/workbench/hooks/useWorkbenchProjectWindowActions'
export { useWorkbenchStandaloneProjectSync } from '@/features/workbench/hooks/useWorkbenchStandaloneProjectSync'
export { useWorkbenchSurfaceState } from '@/features/workbench/hooks/useWorkbenchSurfaceState'
export { useWorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
export { LightEditorPagePresentation } from '@/features/workbench/LightEditorPagePresentation'
export { StandaloneWorkbenchPagePresentation } from '@/features/workbench/StandaloneWorkbenchPagePresentation'
export { WorkbenchPageModelProvider } from '@/features/workbench/WorkbenchPageModelContext'
export { getWorkbenchCommandStatusLabel } from '@/features/workbench/models/commands/workbenchCommandStatusModel'
export { buildWorkbenchContentSearchMatches } from '@/features/workbench/models/files/workbenchContentSearchModel'
