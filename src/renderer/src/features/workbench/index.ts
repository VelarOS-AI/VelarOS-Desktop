/** Workbench feature 公开出口：页面与跨 feature 引用请优先从这里导入。 */
export { ActionPanel } from '@/features/workbench/components/actions/ActionPanel'
export { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
export { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
export {
  TopToolbar,
  type TopToolbarProps,
  WorkbenchTopLeading,
  WorkbenchTopTrailing,
} from '@/features/workbench/components/chrome/TopToolbar'
export { WorkbenchTopBar } from '@/features/workbench/components/chrome/WorkbenchTopBar'
export { CodeInsightPanel } from '@/features/workbench/components/editor/CodeInsightPanel'
export { WorkbenchEmbeddedKernel } from '@/features/workbench/components/embedded/WorkbenchEmbeddedKernel'
export type { WorkbenchEmbeddedKernelLeftMode } from '@/features/workbench/components/embedded/workbenchEmbeddedKernelModel'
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
export { useOpenWorkbenchProjectFromWorkspaceRoot } from '@/features/workbench/hooks/useOpenWorkbenchProjectFromWorkspaceRoot'
export { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'
export { useWorkbenchAgentWorkspaceSignalsReporting } from '@/features/workbench/hooks/useWorkbenchAgentWorkspaceSignalsReporting'
export { useWorkbenchController } from '@/features/workbench/hooks/useWorkbenchController'
export { useWorkbenchEditorNavigationState } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
export { useWorkbenchGitChangeActions } from '@/features/workbench/hooks/useWorkbenchGitChangeActions'
export { useWorkbenchGitState } from '@/features/workbench/hooks/useWorkbenchGitState'
export { useWorkbenchProjectController } from '@/features/workbench/hooks/useWorkbenchProjectController'
export { useWorkbenchProjectWindowActions } from '@/features/workbench/hooks/useWorkbenchProjectWindowActions'
export { useWorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
export { LightEditorPagePresentation } from '@/features/workbench/LightEditorPagePresentation'
export { StandaloneWorkbenchPagePresentation } from '@/features/workbench/StandaloneWorkbenchPagePresentation'
export { WorkbenchPageModelProvider } from '@/features/workbench/WorkbenchPageModelContext'
export { useWorkbenchChatActionBridge } from '@velaros/workbench/hooks/useWorkbenchChatActionBridge'
export { useWorkbenchChatChangePreview } from '@velaros/workbench/hooks/useWorkbenchChatChangePreview'
export { useWorkbenchKeyboardShortcuts } from '@velaros/workbench/hooks/useWorkbenchKeyboardShortcuts'
export { useWorkbenchKeymapController } from '@velaros/workbench/hooks/useWorkbenchKeymapController'
export { useWorkbenchLayoutController } from '@velaros/workbench/hooks/useWorkbenchLayoutController'
export { useWorkbenchPreferences } from '@velaros/workbench/hooks/useWorkbenchPreferences'
export { useWorkbenchProjectGitSettings } from '@velaros/workbench/hooks/useWorkbenchProjectGitSettings'
export { useWorkbenchStandaloneProjectSync } from '@velaros/workbench/hooks/useWorkbenchStandaloneProjectSync'
export { useWorkbenchSurfaceState } from '@velaros/workbench/hooks/useWorkbenchSurfaceState'
export { getWorkbenchCommandStatusLabel } from '@velaros/workbench/models/commands/workbenchCommandStatusModel'
export { buildWorkbenchContentSearchMatches } from '@velaros/workbench/models/files/workbenchContentSearchModel'
export { resolveWorkbenchProjectForRootPath } from '@velaros/workbench/models/project/workbenchProjectResolution'
